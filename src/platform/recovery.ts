import 'server-only'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { backupPath } from './backup'
import { home } from './config'
import { exclusive } from './db'
import { beat, change, leave, readMaintenance, settle, stale, type Maintenance, type MaintenanceState, type Restore } from './maintenance'
import { clearOwn, restoreBackup, type Progress } from './restore'
import { currentVersion, markRestored, write } from './updates'

// The ways out of maintenance by restoring (docs/deployment-strategy.md, "Backup and recovery"). Callers check permission first.
//   resume()      a failed update (state `failed`): puts back the pinned backup and the release in `from`. Also "Run it again" for any
//                 `restoring` that is no longer being run.
//   startOver()   a failed first installation, which has no backup: removes Akrogon's own tables, then setup can start again.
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
const fail = (code: string) => Object.assign(new Error(code), { code })
const codeOf = (error: unknown) => { const c = (error as { code?: unknown })?.code; return typeof c === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(c) ? c : 'FAILED' }
const pointerFile = () => path.join(home(), 'current.txt')
const readPointer = () => (existsSync(pointerFile()) ? readFileSync(pointerFile(), 'utf8').trim() : null)

// Offered only to a failed first installation: no backup was pinned and no migration had been applied when the run began.
// A marker that cannot be read (id '') is never eligible.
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
async function claim(m: Maintenance, expect: MaintenanceState[], kind: Restore['kind'], useFresh: boolean): Promise<{ run: string; changed: boolean }> {
  const run = randomUUID()
  try {
    return await exclusive('BUSY', async () => {
      const now = readMaintenance()
      if (now?.id !== m.id || !expect.includes(now.state)) throw fail('UNFINISHED')
      if (now.state === 'restoring' && now.restore?.active && !stale(now)) throw fail('BUSY')
      const before = now.restore
      const restore: Restore = { kind, run, active: true, changed: before?.changed ?? false, loaded: before?.loaded ?? false, phase: null, error: null, chosen: before?.chosen ?? null, fresh: before?.fresh ?? null }
      change(now.id, { state: 'restoring', restore, ...(useFresh && restore.fresh ? { backup: restore.fresh } : {}) }, expect)
      return { run, changed: restore.changed }
    })
  } catch (error) {
    if (['BUSY', 'UNFINISHED', 'LOST'].includes((error as { code?: string }).code ?? '')) throw error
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
  // No update when the run began on the release that is still there (own run, or a chosen file), or in a deploy slot with no pointer.
  const updated = m.from !== m.to && (m.from !== null || readPointer() === m.to)
  if (updated) {
    if (m.from) write(pointerFile(), m.from)
    else rmSync(pointerFile(), { force: true })
    markRestored(m)
    mkdirSync(path.join(home(), 'tmp'), { recursive: true })
    writeFileSync(path.join(home(), 'tmp', 'restart.txt'), new Date().toISOString())
  }
  if (!leave(id, ['restoring'])) throw fail('LOST')
}

async function execute(m: Maintenance, expect: MaintenanceState[], kind: Restore['kind'], useFresh = false) {
  const { id } = m
  if (m.state === 'restoring' && m.restore?.loaded && !(m.restore.active && !stale(m))) return finish(id) // the data is in: only the finish is repeated
  if (currentVersion() !== m.to) throw fail('WRONG_VERSION') // the engine runs from the release that touched the database
  const target = useFresh ? m.restore?.fresh : m.backup
  const file = kind === 'backup' ? (target ? backupPath(target) : null) : null
  if (kind === 'backup' && (!file || !existsSync(file))) throw fail('NO_BACKUP')
  if (kind === 'reset' && !canStartOver(m)) throw fail('NOT_FIRST_INSTALL')

  const { run, changed: before } = await claim(m, expect, kind, useFresh)
  const stop = beat(id)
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

export async function resume() {
  const m = settle()
  if (!m || m.id === '' || (m.state !== 'failed' && m.state !== 'restoring')) throw fail('UNFINISHED')
  if (m.restore?.active && !stale(m)) throw fail('BUSY')
  return execute(m, ['failed', 'restoring'], m.restore?.kind ?? 'backup')
}
export async function startOver() {
  const m = settle()
  if (!canStartOver(m)) throw fail('NOT_FIRST_INSTALL')
  if (m!.restore?.active && !stale(m!)) throw fail('BUSY')
  return execute(m!, ['failed', 'restoring'], 'reset')
}
// After a chosen file could not be restored and the database is damaged: the backup made just before is restored instead.
export async function restoreFreshBackup() {
  const m = settle()
  if (m?.state !== 'restoring' || !m.restore?.fresh || m.restore.loaded) throw fail('UNFINISHED')
  if (m.restore.active && !stale(m)) throw fail('BUSY')
  return execute(m, ['restoring'], 'backup', true)
}
