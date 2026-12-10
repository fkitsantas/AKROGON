import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import path from 'node:path'
import { home, shared } from './config'
import type { HistoryActor } from './db/history'
import { stylesheetLinks } from './stylesheet'

// Maintenance mode (docs/deployment-strategy.md, "Upgrades"). The state is one small file in shared/, never the database: it
// must work when the database is damaged, and the proxy must not need a connection to refuse visitors.
//   preparing  an update or migration run has entered maintenance and is making the backup. Nothing is changed yet.
//   prepared   the backup is made and checked. Waiting for a person to apply the database changes or cancel (for an automatic update, the
//              scheduled task applies them instead: updates-plan.ts).
//   migrating  a migration may be running. Never run again by anything: whatever happens next ends in `failed` or in the file's removal.
//   failed     a migration failed or its process died. Only a restore (or, for a first installation, starting over) leaves this state.
//   restoring  src/platform/recovery.ts is putting a backup back (or clearing a first installation). `restore` says how far it got.
//              Stale means a person may press "Run it again"; nothing else (no visitor, tick, restart or launcher) ever runs it.
// A process may be killed at any point. Each write is whole or absent (temporary file, fsync, rename, fsync of the folder).
/** The stages of one maintenance attempt; described above. */
export type MaintenanceState = 'preparing' | 'prepared' | 'migrating' | 'failed' | 'restoring'
/** The maintenance marker: one small JSON file in shared/. Changed only through the functions of this module, which check the attempt's id. */
export type Maintenance = {
  id: string // one attempt; every later write must name it
  state: MaintenanceState
  from: string | null // the release to go back to; null in a deploy slot
  to: string
  backup: string | null // pinned: never pruned while the file exists
  applied: string[] // migrations applied when the backup was made
  migration: string | null // the one running or, in `failed`, the one that failed
  completed: string[] // finished in this attempt
  failure: string | null // a code, never a message
  startedAt: string
  heartbeat: string
  automatic?: boolean // the scheduled task installed this update, so the scheduled task applies it (src/platform/updates-plan.ts)
  notified?: boolean // the Administrators were emailed about a stop, or the scheduled task gave up: it never acts on this attempt again
  // Only while restoring (and after a failed restore returns to `failed`). Never a message, only codes and names of our own files.
  restore?: Restore
}
/** The state of one restore run, kept in the marker while it runs. */
export type Restore = {
  kind: 'backup' | 'reset' // `reset`: a first installation has no backup, so Akrogon's own tables are removed
  run: string // one press; only the press that owns it may write
  active: boolean // false when the process that ran it has finished or failed: "Run it again" is offered at once
  changed: boolean // EVER: the first drop was started in any attempt. A later attempt that changed nothing must not make this false
  loaded: boolean // the data is committed; only the finish may be repeated
  update: boolean // decided once, at the first claim: this run undoes an update, so the finish moves the pointer. The finish itself changes what it was decided from
  phase: string | null
  error: string | null // the engine's code of the last failure
  chosen: string | null // Part 2: the backup a person picked (also `backup` until the person switches to `fresh`)
  fresh: string | null // Part 2: the backup of the state before the restore
  actor?: HistoryActor | null // who started it (copied by name), for the history entry the finish writes. A run that is run again keeps the first
}
// Every backup file the marker names: none of them is ever pruned while the marker exists.
export const pinned = (m: Maintenance | null = readMaintenance()) => [m?.backup, m?.restore?.chosen, m?.restore?.fresh].filter((name): name is string => !!name)

/** How long a heartbeat may be silent before the attempt counts as stopped. */
export const STALE_MS = 90_000
/** How often a running process writes its heartbeat. */
export const BEAT_MS = 5_000
const fail = (code: string) => Object.assign(new Error(code), { code })
const stateFile = () => path.join(shared(), 'maintenance.json')
const codeFile = () => path.join(shared(), 'maintenance-code.txt')
const pointerFile = () => path.join(home(), 'current.txt')

function put(file: string, text: string, create = false) {
  const temporary = `${file}.${randomUUID()}`
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try { writeSync(fd, text); fsyncSync(fd) } finally { closeSync(fd) }
    if (create) linkSync(temporary, file) // fails if the file exists: only one process can enter maintenance
    else renameSync(temporary, file)
  } catch (error) { rmSync(temporary, { force: true }); throw error }
  if (create) rmSync(temporary, { force: true })
  const folder = openSync(path.dirname(file), 'r')
  try { fsyncSync(folder) } finally { closeSync(folder) }
}

// A file that exists but cannot be read still means maintenance (closed, not open), and nothing may be changed from it.
const UNREADABLE: Maintenance = { id: '', state: 'failed', from: null, to: '', backup: null, applied: [], migration: null, completed: [], failure: 'UNREADABLE', startedAt: '', heartbeat: '' }
/** The marker as it is on disk: null when there is none, and an unreadable file counts as `failed` (closed). Read only. */
export function readMaintenance(): Maintenance | null {
  let text: string
  try { text = readFileSync(stateFile(), 'utf8') } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : UNREADABLE }
  try {
    const value = JSON.parse(text) as Maintenance
    return typeof value?.id === 'string' && ['preparing', 'prepared', 'migrating', 'failed', 'restoring'].includes(value.state) ? value : UNREADABLE
  } catch { return UNREADABLE }
}
// Cheap enough for every request: the proxy uses it.
export const inMaintenance = () => existsSync(stateFile())

const stamp = () => new Date().toISOString()
/** Starts maintenance for one attempt: writes the code file and the marker, and fails with BUSY if another attempt already owns them. */
export function enter(from: string | null, to: string, applied: string[]): Maintenance {
  const state: Maintenance = { id: randomUUID(), state: 'preparing', from, to, backup: null, applied, migration: null, completed: [], failure: null, startedAt: stamp(), heartbeat: stamp() }
  // Claim the marker first (an exclusive link: one process wins), and only then write the code. A refused attempt writes nothing, so it can
  // never replace the winner's code. Between the two writes the marker exists without a code, and /maintenance simply has none to accept.
  try { put(stateFile(), JSON.stringify(state), true) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw fail('BUSY') // not an error to hide: another run owns the files
    throw error
  }
  try { put(codeFile(), randomBytes(16).toString('hex') + '\n') } catch (error) { // 128 bits, so no counter or lockout that a stranger could use against the Administrator
    rmSync(stateFile(), { force: true })
    throw error
  }
  return state
}
// Changes the attempt `id` owns, and only while it is in one of the states `expect` names: a write made from an outdated view (this process
// was frozen, or another one cancelled or settled the attempt) is refused with LOST. There is no compare-and-swap on a file, so this narrows
// the window and the database lock (cancel, apply) closes it. Another process that took over, or the file's removal, ends the caller's work.
export function change(id: string, changes: Partial<Maintenance>, expect: MaintenanceState[]): Maintenance {
  const now = readMaintenance()
  if (!now || now.id !== id || !expect.includes(now.state)) throw fail('LOST')
  const next = { ...now, ...changes, heartbeat: stamp() }
  put(stateFile(), JSON.stringify(next))
  return next
}
// False when the attempt is not (or no longer) in a state `expect` names: nothing is removed then.
export function leave(id: string, expect: MaintenanceState[]): boolean {
  const now = readMaintenance()
  if (now?.id !== id || !expect.includes(now.state)) return false
  rmSync(stateFile(), { force: true })
  rmSync(codeFile(), { force: true }) // the code works only while the file it belongs to exists
  return true
}
// Keeps the heartbeat fresh while long work runs in this process. If the process dies, it goes stale and settle() decides.
// It beats only for the states it was started for (and, for a restore, only for that run), and stops for good the first time the file is
// in another state, gone or someone else's: a frozen process that wakes later must not make another run look alive.
/** Starts the heartbeat for attempt `id`; the returned function stops it. Call the stop in a `finally`. */
export function beat(id: string, { states = ['preparing', 'prepared', 'migrating'], run }: { states?: MaintenanceState[]; run?: string } = {}): () => void {
  const timer = setInterval(() => {
    try {
      if (run !== undefined && readMaintenance()?.restore?.run !== run) throw fail('LOST')
      change(id, {}, states)
    } catch (error) { if ((error as { code?: string }).code === 'LOST') clearInterval(timer) /* any other failure: a stale heartbeat is how the others find out */ }
  }, BEAT_MS)
  timer.unref()
  return () => clearInterval(timer)
}
/** The maintenance code the Administrator types on /maintenance, or null when there is none. Never logged or sent. */
export const maintenanceCode = () => { try { return readFileSync(codeFile(), 'utf8').trim() } catch { return null } }

/** True when the attempt's heartbeat is too old, so the process that owns it has stopped or cannot be known to be alive. */
export const stale = (m: Maintenance) => !(Date.now() - Date.parse(m.heartbeat) < STALE_MS) // also true for an unreadable time
// What a stopped process leaves behind (no database needed):
//  - preparing, stale: nothing was changed, so the files go and the update can be tried again.
//  - prepared, stale, with the pointer still at `from`: the update was never switched to. The same when the launcher went back.
//  - migrating, stale: the process died or was stopped. A migration may be half done, so it is `failed`, never run again.
/**
 * Called on every request through inMaintenance() and before the update and restore steps. Settles a stopped process's attempt if it is
 * stale (removes or fails it, as below) and returns the marker as it now is. It never runs any work itself.
 */
export function settle(): Maintenance | null {
  const m = inMaintenance() ? readMaintenance() : null // the common case, every request, is one cheap check
  if (!m || m.id === '' || !stale(m)) return m
  try {
    // A process that was frozen for a while (a stopped container, a swapped-out host) beats again at once: look once more just before writing.
    const again = readMaintenance()
    if (again?.id !== m.id || again.state !== m.state || !stale(again)) return again
    const pointer = existsSync(pointerFile()) ? readFileSync(pointerFile(), 'utf8').trim() : null
    if (m.state === 'preparing' || (m.state === 'prepared' && pointer === m.from)) return leave(m.id, [m.state]) ? null : readMaintenance()
    if (m.state === 'migrating') return change(m.id, { state: 'failed', failure: 'STOPPED' }, ['migrating'])
  } catch { /* another process settled it first, or the disk is full: the next request tries again */ }
  return readMaintenance()
}

// The visitors' page. Plain HTML, no scripts and no assets, and nothing about the state: strangers learn only that the site is closed for a while.
/** The 503 page for strangers while the site is closed. */
export const visitorPage = () => {
  // A stranger learns one thing in every state, and gets one retry-after: that the site is closed for now and when to come back. The state, and the words for an update
  // that stopped, are only behind the maintenance code on /maintenance.
  return new Response(`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>Back soon</title>${stylesheetLinks()}</head>
<body><div class="floor" aria-hidden="true"></div><div class="solo"><p class="mark">Akrogon</p><main class="panel glass"><h1>Back soon</h1>
<p>This site is closed for now while it is being updated or a problem is put right. Please come back later. Nothing you entered has been lost.</p>
<p>If you look after this site, <a href="/maintenance">open the maintenance page</a>.</p></main></div></body></html>
`, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '900', 'cache-control': 'no-store, no-transform' } })
}

// The addresses that still work while the site is closed. Each does its own checking. Health asks nothing of the database, so the
// launcher is never misled; the tick returns before it touches anything; /maintenance needs the code; the rest is static.
/** True for the addresses that answer while the site is closed. */
export const stillOpen = (pathname: string) =>
  pathname === '/api/health' || pathname === '/api/internal/tick' || pathname === '/maintenance' || pathname.startsWith('/maintenance/') || pathname.startsWith('/_next/static/')
