// Server only. Applies database migrations safely: backup first, never twice, only for an accepted update. Called by the setup and update screens,
// whose callers check permission. It drives the maintenance marker (maintenance.ts) so a failed migration keeps the site closed.
import 'server-only'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { UPDATE_LIMIT_MS, backupPath, createBackup } from './backup'
import { checkLinks, filesFolder, manifest, type Listed } from './backup-files'
import { home } from './config'
import { appliedMigrations, migrateUnderLock, pendingMigrations, snapshot } from './db'
import { clashingTables } from './db/created'
import { damagedLiveFiles } from './db/files'
import { UPDATE_HISTORY, countRows } from './db/dump'
import { reapplyErasures } from './db/erasures'
import { beat, change, enter, leave, readMaintenance, settle } from './maintenance'
import { resume } from './recovery'
import type { HistoryActor } from './db/history'
import { currentVersion, updateState } from './updates'
import { verifyBackup } from './verify-backup'

// The one way to apply migrations (docs/deployment-strategy.md, "Upgrades"). The rules, each checked in code:
//  1. Never without a checked backup from the same attempt. An update made it (the old release, while its tables matched the database).
//     Without an update (a copy deployed over FTPS) this release makes it first. An empty
//     database, with no migration applied, has nothing to lose and needs none.
//  2. Never twice. The file says `migrating` before the first SQL. Whatever happens next, the file stays until a restore or success removes it.
//  3. Only the version the update installed, and only once the launcher has accepted that version, because until then it may go back.
const QUIET_MS = 2_000
const fail = (code: string) => Object.assign(new Error(code), { code })
const code = (error: unknown) => { const c = (error as { code?: unknown })?.code; return typeof c === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(c) ? c : 'FAILED' }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const pointer = () => { const file = path.join(home(), 'current.txt'); return existsSync(file) ? readFileSync(file, 'utf8').trim() : null }
const pending = () => updateState()?.state === 'pending' && updateState()?.to === currentVersion()

// Every file is in the backup the update waits on: a link of the right size for each, and none of them known to be damaged, because a link to damaged bytes is no copy (#126).
/** Throws NO_BACKUP if a file's link is missing or the wrong size, or FILE_DAMAGED if a live file is known to be damaged. */
export async function checkBackupFiles(entries: Listed[], file: string, rows: Record<string, number>): Promise<void> {
  try { checkLinks(entries, filesFolder(file)) } catch { throw fail('NO_BACKUP') }
  if ('files' in rows && 'audit_entries' in rows && (await snapshot(damagedLiveFiles)) > 0) throw fail('FILE_DAMAGED')
}


/**
 * After a failed run (marker `failed`, backup pinned): puts the backup back and the previous release, and opens the site, by the same path as
 * "Restore the backup" on /maintenance (`resume`), as `actor`. Returns the error to throw: ROLLED_BACK when it worked, ROLLBACK_FAILED when it
 * did not (the site then stays closed, and /maintenance offers "Run it again"). Anything else, such as a first installation with no backup, is `cause`.
 * Never runs a migration again. The request's own time limit applies, as it does to the restore.
 */
export async function rollBack(actor: HistoryActor, cause?: unknown): Promise<unknown> {
  const m = readMaintenance()
  if (m?.state !== 'failed' || !m.backup) return cause
  try { await resume(actor) } catch (error) { console.error('Rollback failed:', code(error)); return fail('ROLLBACK_FAILED') }
  return fail('ROLLED_BACK')
}

/**
 * Applies the waiting database changes under the migration lock, after a checked backup (made here when the update did not make one).
 * Callers check permission first: the Apply button (`database.apply`), the scheduled task (the tick route checks its secret), or setup.
 * Refuses with a code (BUSY, UNFINISHED, WRONG_VERSION, RESTART_NEEDED, CHANGED_SINCE_BACKUP, UPDATE_NOT_ACCEPTED, LOST, ...) and changes nothing.
 * With `rollbackAs`, a migration that fails is undone at once (rollBack) instead of waiting for a person; without it, as for a first
 * installation, the site stays closed as before. Writes only the maintenance marker: the caller records `database.applied`. Returns the names applied.
 */
export async function applyDatabaseChanges(rollbackAs?: HistoryActor): Promise<string[]> {
  const version = currentVersion()
  let m = settle()
  if (m && m.state !== 'prepared') throw fail(m.state === 'preparing' ? 'BUSY' : 'UNFINISHED')
  if (m && (m.to !== version || (pointer() !== null && pointer() !== version))) throw fail('WRONG_VERSION')
  // The pointer still at `from` means no update was switched to: another process of this site made the marker for its own run, and removes it.
  if (m && pointer() === m.from) throw fail('BUSY')

  // After a restore moved the pointer back, this process still runs the release that failed, until the host restarts it.
  if (!m && pointer() !== null && pointer() !== version) throw fail('RESTART_NEEDED')

  let own = false // this call made the marker, so a refusal before the first migration can take it away again
  if (!m) {
    if (!(await pendingMigrations()).length) return []
    const applied = await appliedMigrations()
    m = enter(pointer() === null ? null : version, version, applied)
    own = true
    const stop = beat(m.id)
    try {
      await sleep(QUIET_MS) // requests that began before maintenance get time to finish before the snapshot
      m = change(m.id, { state: 'prepared', backup: applied.length ? await createBackup(UPDATE_LIMIT_MS) : null }, ['preparing'])
    } catch (error) { leave(m.id, ['preparing', 'prepared']); throw error } finally { stop() }
  }

  const { id } = m
  let started = false
  const stop = beat(id)
  let names: string[]
  try {
    names = await migrateUnderLock({
      start: async (names, run) => {
        // Under the lock and before anything changes: a table another program (or lost records) already has, with a name a migration would create.
        if ((await clashingTables(run)).length) throw fail('TABLE_EXISTS')
        const now = readMaintenance()
        if (now?.id !== id || now.state !== 'prepared') throw fail('UNFINISHED')
        // The database is the one the backup saw: nobody applied a migration, and no table has gained or lost a row.
        if (JSON.stringify(await appliedMigrations()) !== JSON.stringify(now.applied)) throw fail('CHANGED_SINCE_BACKUP')
        if (now.backup) {
          const file = backupPath(now.backup)
          if (!file) throw fail('NO_BACKUP')
          // The entries the update itself adds to the history are counted out of the file as they go past (see UPDATE_HISTORY).
          let table = '', actionAt = -1, own = 0
          const found = manifest()
          const { rows } = await verifyBackup(file, { deadline: Date.now() + UPDATE_LIMIT_MS, onLine: (text) => {
            found.onLine(text)
            if (text[0] === '{') { const head = JSON.parse(text) as { table?: string; columns?: { name: string }[] }; if (head.table) { table = head.table; actionAt = table === 'audit_entries' ? (head.columns?.findIndex((c) => c.name === 'action') ?? -1) : -1 } }
            else if (actionAt >= 0 && UPDATE_HISTORY.includes((JSON.parse(text) as string[])[actionAt]!)) own++
          } }).catch(() => { throw fail('NO_BACKUP') })
          if ('audit_entries' in rows) rows['audit_entries']! -= own
          await checkBackupFiles(found.entries, file, rows)
          // On a connection of its own, never on the one that holds the lock: that transaction stays open while the migrations run, and it would keep a
          // shared lock on every table it has read, so a migration that alters one of them would wait for ever.
          if (JSON.stringify(await snapshot((read) => countRows(read, Object.keys(rows)))) !== JSON.stringify(rows)) throw fail('CHANGED_SINCE_BACKUP')
        } else if (now.applied.length) throw fail('NO_BACKUP')
        if (pending()) throw fail('UPDATE_NOT_ACCEPTED') // the launcher may still go back to the previous version
        await sleep(1000) // a launcher that read the file just before may still write `pending`
        change(id, { state: 'migrating', migration: names[0] ?? null, completed: [] }, ['prepared'])
        started = true // from here on, whatever fails is `failed`, except the one check below, which runs before any SQL
        if (pending()) { // nothing ran, so nothing needs a restore: back to `prepared`
          change(id, { state: 'prepared', migration: null }, ['migrating'])
          started = false
          throw fail('UPDATE_NOT_ACCEPTED')
        }
      },
      step: async (name, apply) => {
        // Refused (LOST) if settle() marked this attempt `failed` meanwhile (a frozen process): then no further migration starts.
        change(id, { migration: name }, ['migrating'])
        await apply()
        change(id, { completed: [...(readMaintenance()?.completed ?? []), name] }, ['migrating'])
      },
    })
    // A backup of an older release that was restored had to wait for its schema (recovery.ts, finish): the erasures made since are applied now, while the site is still closed. If this fails the
    // update is `failed` and the site stays closed, because a person who is not erased must not be let in.
    if (names.length) await reapplyErasures({ kind: 'system', id: null, name: 'Akrogon', officeId: null, officeName: null })
  } catch (error) {
    // Before the first migration the marker only goes back to `prepared`, and nothing needs repair. Later it is `failed`, for good.
    let marked = false // only the attempt that wrote `failed` itself rolls back: a LOST one belongs to someone else now
    try {
      if (started) { change(id, { state: 'failed', failure: code(error) }, ['migrating']); marked = true }
      else if (own) leave(id, ['prepared'])
    } catch { /* the file is gone or unwritable: a stale `migrating` is `failed` too */ }
    if (started) console.error('Migration failed:', code(error))
    throw marked && rollbackAs ? await rollBack(rollbackAs, error) : error
  } finally { stop() }
  // Not started: nothing was left to apply once the lock was ours, so the site opens again. Otherwise LOST: marked `failed` meanwhile, and it stays closed.
  if (!leave(id, [started ? 'migrating' : 'prepared'])) throw fail('LOST')
  return names
}
