// Server only. The restore flow behind the maintenance and Backups pages: the order of steps and the marker updates that keep a killed restore repeatable.
// The database work itself is in restore.ts; the marker is in maintenance.ts. The callers (maintenance and backups actions) check permission.
import 'server-only'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { UPDATE_LIMIT_MS, backupPath, createBackup, listBackups } from './backup'
import { home, shared } from './config'
import { appliedMigrations, exclusive, pendingMigrations } from './db'
import { clashingTables } from './db/created'
import { cutAccess, reapplyErasures } from './db/erasures'
import { writeRestoreEntry, type HistoryActor } from './db/history'
import { beat, change, enter, leave, readMaintenance, settle, stale, type Maintenance, type MaintenanceState, type Restore } from './maintenance'
import { clearOwn, restoreBackup, type Progress } from './restore'
import { currentVersion, markRestored, takeInstallLock, updateState, write } from './updates'

// The ways out of maintenance by restoring (docs/deployment-strategy.md, "Backup and recovery"). Callers check permission first.
//   resume()      a failed update (state `failed`): puts back the pinned backup and the release in `from`. Also "Run it again" for any
//                 `restoring` that is no longer being run.
//   startOver()   a failed first installation, which has no backup: removes Akrogon's own tables, then setup can start again.
//   restoreChosen(name)  a healthy site: a fresh backup of the present state first, then the chosen file.
//   restoreFreshBackup()     after a restore of a chosen file failed: restore the fresh backup instead.
//
// The marker (src/platform/maintenance.ts) says `restoring` BEFORE the engine deletes anything, and `restore.changed` is set before the first
// drop and never goes back to false once any attempt had it true: the engine's `changed: false` describes one call only, and a later
// LOCKED or BUSY says nothing about the tables an earlier attempt dropped. Only an attempt that never changed anything may return to
// `failed` (or open the site, for a chosen file). The engine runs from the release that touched the database, so before the pointer moves.
//
// The finish is repeatable after a kill at any point, and its order matters: the pointer back to `from`, update.json to `failed` with its
// own reason, restart.txt, and only then the marker (and with it the code) is removed. If `loaded` was recorded, only the finish is repeated.
// Two presses cannot both start: the marker is claimed under the database lock, where a live `restore.run` refuses the second.
const QUIET_MS = 2_000 // requests that began before maintenance get this long to finish before the backup's snapshot is taken
const fail = (code: string) => Object.assign(new Error(code), { code })
// Used when the marker names nobody who started the run: only the maintenance page can have run it.
const MAINTENANCE_ACTOR: HistoryActor = { kind: 'maintenance-code', id: null, name: 'Maintenance code', officeId: null, officeName: null }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const codeOf = (error: unknown) => { const c = (error as { code?: unknown })?.code; return c === 'ENOSPC' || c === 'EDQUOT' ? 'DISK_FULL' : typeof c === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(c) ? c : 'FAILED' }
const pointerFile = () => path.join(home(), 'current.txt')
const readPointer = () => (existsSync(pointerFile()) ? readFileSync(pointerFile(), 'utf8').trim() : null)
const resultFile = () => path.join(shared(), 'last-restore.json')

// Offered only to a failed first installation: no backup was pinned and no migration had been applied when the run began.
// A marker that cannot be read (id '') is never eligible.
/** True for a failed first installation that may be started over: no backup was pinned and no migration had been applied. */
export const canStartOver = (m: Maintenance | null) =>
  !!m && m.id !== '' && !m.backup && m.applied.length === 0 && (m.state === 'failed' || (m.state === 'restoring' && m.restore?.kind === 'reset'))
// Part 2's marker has a chosen file; nothing else does.
const isChosen = (m: Maintenance) => !!m.restore?.chosen

function patch(id: string, run: string, changes: Partial<Restore>): Maintenance {
  const now = readMaintenance()
  if (now?.id !== id || now.state !== 'restoring' || !now.restore || now.restore.run !== run) throw fail('LOST') // someone else owns it now
  return change(id, { restore: { ...now.restore, ...changes } }, ['restoring'])
}

// Under the database lock, so two presses (or a press and a "Run it again") cannot both pass: the second finds a live run and gets BUSY.
async function claim(m: Maintenance, expect: MaintenanceState[], kind: Restore['kind'], useFresh: boolean, actor: HistoryActor | null): Promise<{ run: string; changed: boolean }> {
  const run = randomUUID()
  try {
    return await exclusive('BUSY', async (run_) => {
      const now = readMaintenance()
      if (now?.id !== m.id || !expect.includes(now.state)) throw fail('UNFINISHED')
      if (now.state === 'restoring' && now.restore?.active && !stale(now)) throw fail('BUSY')
      // The first attempt of a chosen restore only: a table that a pending migration would create, and another program already has, is not ours to drop.
      // Never in "Run it again" after a partial attempt, when the tables the models name are ours.
      if (now.state === 'preparing' && (await clashingTables(run_)).length) throw fail('TABLE_EXISTS')
      const before = now.restore
      const update = before?.update ?? (now.from !== now.to && (now.from !== null || readPointer() === now.to))
      const restore: Restore = { kind, run, active: true, changed: before?.changed ?? false, loaded: before?.loaded ?? false, update, phase: null, error: null, chosen: before?.chosen ?? null, fresh: before?.fresh ?? null,
        actor: useFresh ? actor : before?.actor ?? actor } // the backup made just before is restored on the maintenance page's own say-so: that is a different decision
      change(now.id, { state: 'restoring', restore, ...(useFresh && restore.fresh ? { backup: restore.fresh } : {}) }, expect)
      return { run, changed: restore.changed }
    })
  } catch (error) {
    if (['BUSY', 'UNFINISHED', 'LOST', 'TABLE_EXISTS'].includes((error as { code?: string }).code ?? '')) throw error
    throw fail('DATABASE_UNREACHABLE') // the lock cannot be asked, so nothing was started
  }
}

// What the engine reports is written to the marker, so the page shows it and a killed run says how far it got.
async function note(id: string, run: string, p: Progress) {
  if (p.phase === 'dropping') patch(id, run, { changed: true, phase: p.phase }) // before the drop is started
  else if (p.phase === 'loaded') patch(id, run, { loaded: true, phase: p.phase })
  else if (readMaintenance()?.restore?.phase !== p.phase) patch(id, run, { phase: p.phase }) // 'loading' repeats for every batch: once
}

// Every step can be repeated. The marker goes last, and with it the code.
async function finish(id: string) {
  const m = readMaintenance()
  if (m?.id !== id || m.state !== 'restoring' || !m.restore?.loaded) throw fail('UNFINISHED')
  // The history entry: after the data is back and before the site opens. The attempt's own id is the entry's, so a repeat writes nothing more.
  // Nobody can have read the history of a restore that has not finished, and a backup from before the history table existed has none to add to.
  if (m.restore.kind === 'backup' && m.backup) {
    await writeRestoreEntry({ id: id, actor: m.restore.actor ?? MAINTENANCE_ACTOR, file: m.backup, fresh: m.restore.fresh && m.restore.fresh !== m.backup ? m.restore.fresh : null })
    // A person erased after this backup was made must not come back (src/platform/revocations.ts). Their access is cut now, always and whatever the schema (cutAccess); the erasure itself
    // follows here if no migration is pending, otherwise in migration.ts once they are applied (while the site is still closed). Not caught: if it fails the site stays closed and
    // "Run it again" repeats it, because a person who is not erased must not be let in. Chosen over keeping the site closed until the migrations ran: that would need a person to press Update first.
    await cutAccess()
    if (!(await pendingMigrations()).length) await reapplyErasures(m.restore.actor ?? MAINTENANCE_ACTOR)
  }
  // Decided at the first claim and kept in the marker: removing the pointer (a slot) would change the answer on a repeat.
  if (m.restore.update) {
    if (m.from) write(pointerFile(), m.from)
    else rmSync(pointerFile(), { force: true })
    markRestored(m)
    mkdirSync(path.join(home(), 'tmp'), { recursive: true })
    writeFileSync(path.join(home(), 'tmp', 'restart.txt'), new Date().toISOString())
  }
  if (isChosen(m)) {
    // The marker is about to go, so what happened stays readable on /backups. Only names of our own files, never content.
    write(resultFile(), JSON.stringify({ at: new Date().toISOString(), restored: m.backup, chosen: m.restore!.chosen, fresh: m.restore!.fresh, pending: await pendingMigrations().catch(() => null) }))
  }
  if (!leave(id, ['restoring'])) throw fail('LOST')
}
/** What the last chosen-file restore did, for the Backups page, or null. Holds names of our own files only. */
export const lastRestore = () => { try { return JSON.parse(readFileSync(resultFile(), 'utf8')) as { at: string; restored: string; chosen: string; fresh: string | null; pending: string[] | null } } catch { return null } }

async function execute(m: Maintenance, expect: MaintenanceState[], kind: Restore['kind'], actor: HistoryActor | null, useFresh = false) {
  const { id } = m
  if (m.state === 'restoring' && m.restore?.loaded && !(m.restore.active && !stale(m))) return finish(id) // the data is in: only the finish is repeated
  if (currentVersion() !== m.to) throw fail('WRONG_VERSION') // the engine runs from the release that touched the database
  const target = useFresh ? m.restore?.fresh : m.backup
  const file = kind === 'backup' ? (target ? backupPath(target) : null) : null
  if (kind === 'backup' && (!file || !existsSync(file))) throw fail('NO_BACKUP')
  if (kind === 'reset' && !canStartOver(m)) throw fail('NOT_FIRST_INSTALL')

  const { run, changed: before } = await claim(m, expect, kind, useFresh, actor)
  const stop = beat(id, { states: ['restoring'], run })
  try {
    const onProgress = (p: Progress) => note(id, run, p)
    if (kind === 'backup') await restoreBackup(file!, { onProgress })
    else { await clearOwn({ onProgress }); patch(id, run, { loaded: true, phase: 'loaded' }) }
    stop()
    await finish(id)
  } catch (error) {
    const code = codeOf(error)
    const now = readMaintenance()
    if (now?.id === id && now.state === 'restoring' && now.restore?.run === run) {
      const never = !before && (error as { changed?: boolean }).changed === false && !now.restore.loaded
      try {
        if (never && isChosen(now)) leave(id, ['restoring']) // nothing was touched, and a healthy site can open again
        else if (never) change(id, { state: 'failed', restore: { ...now.restore, active: false, changed: false, phase: null, error: code } }, ['restoring'])
        else patch(id, run, { active: false, error: code }) // stays closed, and says "Run it again"
      } catch { /* the file went away or cannot be written: a stale restoring says the same */ }
    }
    console.error('Restore failed:', code)
    throw error
  } finally { stop() }
}

/** Restores the pinned backup after a failed update, or repeats a restore that is no longer being run. Throws UNFINISHED or BUSY, or any code of restoreBackup. */
export async function resume(actor: HistoryActor) {
  const m = settle()
  if (!m || m.id === '' || (m.state !== 'failed' && m.state !== 'restoring')) throw fail('UNFINISHED')
  if (m.restore?.active && !stale(m)) throw fail('BUSY')
  return execute(m, ['failed', 'restoring'], m.restore?.kind ?? 'backup', actor)
}
/** Clears Akrogon's own tables after a failed first installation. Throws NOT_FIRST_INSTALL or BUSY. */
export async function startOver() {
  const m = settle()
  if (!canStartOver(m)) throw fail('NOT_FIRST_INSTALL')
  if (m!.restore?.active && !stale(m!)) throw fail('BUSY')
  return execute(m!, ['failed', 'restoring'], 'reset', null)
}
// After a chosen file could not be restored and the database is damaged: the backup made just before is restored instead.
export async function restoreFreshBackup(actor: HistoryActor) {
  const m = settle()
  if (m?.state !== 'restoring' || !m.restore?.fresh || m.restore.loaded) throw fail('UNFINISHED')
  if (m.restore.active && !stale(m)) throw fail('BUSY')
  return execute(m, ['restoring'], 'backup', actor, true)
}

// A healthy site. Both files are pinned in the marker before anything else is written, so pruning cannot remove either. If the fresh backup
// fails, nothing has changed: the marker goes and the site opens. A backup of an older release leaves pending migrations, which the
// existing guarded path (applyDatabaseChanges: its own backup, maintenance, then the changes) applies later, when a person says so.
/** Restores a backup a person picked, on a healthy site, after a fresh backup of the present state. Returns the fresh backup's name. Throws NOT_FOUND, IN_MAINTENANCE, UPDATE_NOT_ACCEPTED, RESTART_NEEDED, TABLE_EXISTS, or a restore code. */
export async function restoreChosen(name: string, actor: HistoryActor): Promise<{ fresh: string }> {
  const entry = listBackups().find((file) => file.name === name)
  if (!entry) throw fail('NOT_FOUND')
  const version = currentVersion()
  let m: Maintenance
  // The folder an update holds from its start: with it, either this restore sees the update's marker, or the update (which looks at the
  // marker after taking it) sees this one. Released as soon as the marker exists.
  const release = takeInstallLock()
  try {
    if (settle()) throw fail('IN_MAINTENANCE')
    const update = updateState()
    if (update?.state === 'pending' && update.to === version) throw fail('UPDATE_NOT_ACCEPTED') // the launcher may still go back
    if (readPointer() !== null && readPointer() !== version) throw fail('RESTART_NEEDED') // this is not the release the pointer names: a later "Run it again" could never run the engine
    const applied = await appliedMigrations() // first: an unreachable database leaves no trace
    m = enter(readPointer() === null ? null : version, version, applied)
  } finally { release() }
  const stopEarly = beat(m.id)
  let fresh: string
  try {
    // Before the fresh backup, and again under the lock before the drop (claim): the tables a pending migration would create are not ours.
    if ((await exclusive('BUSY', clashingTables)).length) throw fail('TABLE_EXISTS')
    const empty: Restore = { kind: 'backup', run: '', active: false, changed: false, loaded: false, update: false, phase: null, error: null, chosen: name, fresh: null, actor }
    change(m.id, { backup: name, restore: empty }, ['preparing']) // pinned before the fresh backup is made: its pruning must not take this file
    await sleep(QUIET_MS)
    fresh = await createBackup(UPDATE_LIMIT_MS)
    change(m.id, { restore: { ...empty, fresh } }, ['preparing'])
  } catch (error) { leave(m.id, ['preparing']); throw Object.assign(error as Error, { attempt: m.id }) } finally { stopEarly() }
  try { await execute(readMaintenance()!, ['preparing'], 'backup', actor) } catch (error) {
    try { leave(m.id, ['preparing']) } catch { /* it is `restoring` or gone: execute() has dealt with it */ } // refused before the claim: the site opens at once
    throw Object.assign(error as Error, { fresh, attempt: m.id })
  }
  return { fresh }
}
