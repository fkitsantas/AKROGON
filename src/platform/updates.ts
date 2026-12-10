// Server only. Self-update: finds a signed release on the update site, downloads and checks it, unpacks it beside the running one, and switches the launcher's
// pointer (current.txt) to it. The launcher (launcher/app.js) goes back if the new version does not answer. Callers check permission, except scheduledUpdate (the cron tick).
import 'server-only'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { UPDATE_LIMIT_MS, createBackup } from './backup'
import { config, home, shared } from './config'
import { appliedMigrations, exclusive } from './db'
import { STALE_MS, beat, change, enter, leave, readMaintenance, settle } from './maintenance'
import { unzip } from './unzip'

// Trust comes from the signature, not from the website or the network: the private key is never kept on the website (akrogon.org).
type Manifest = { version: string; channel: 'stable' | 'preview'; sha256: string; size: number; node: string; migrations: string[]; notes: string; released: string }
// launcher/app.js marks this done once `to` answers a request, or goes back to `from` if it cannot.
type State = { state: 'pending' | 'done' | 'failed'; from: string | null; to: string; startedAt: string; starts: number; firstStart?: number; reason?: string }
/** A newer release as shown on the Updates page. `changesDatabase` means it has migrations this release lacks. */
export type Available = { version: string; notes: string; released: string; changesDatabase: boolean; bytes?: number }
/** The result of the last look for an update, kept in shared/update-check.json. */
export type Check = { at: string; available: Available | null; error?: string }

const HOUR = 3600_000
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/
/** The version of the running release. */
export const currentVersion = () => process.env.AKROGON_VERSION ?? '0.0.0'
const releaseFolder = () => process.env.AKROGON_RELEASE ?? process.cwd()
const releases = () => path.join(home(), 'releases')
/** The folder whose existence means an update or a restore is under way. */
export const installLock = () => path.join(releases(), '.incoming')
const stateFile = () => path.join(home(), 'update.json')
const checkFile = () => path.join(shared(), 'update-check.json')

const failure = (code: string) => Object.assign(new Error(code), { code })
const readJson = <T>(file: string): T | null => { try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null } }
/** Writes a file whole or not at all (temporary file, then rename). */
export function write(file: string, text: string) {
  const temporary = `${file}.${randomUUID()}`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}
/** True if version `a` is later than `b`. Both are three numbers with dots. */
export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]]
  const i = x.findIndex((n, index) => n !== y[index])
  return i >= 0 && x[i]! > y[i]!
}

/** The update settings with their defaults. */
export const settings = () => ({ channel: 'stable' as const, automatic: false, url: 'https://akrogon.org/releases', ...config().updates })
/** The last check's result, or null. */
export const lastCheck = () => readJson<Check>(checkFile())
/** The state the launcher reads and finishes (update.json), or null. */
export const updateState = () => readJson<State>(stateFile())
// After a restore that undid an update: `failed` with its own reason, so that the scheduled task never installs the same version again by
// itself, and a launcher (which acts only on `pending`) leaves it alone. `from` comes from the maintenance marker.
/** Marks an update undone by a restore as failed, so it is not installed again by itself. */
export function markRestored(m: { from: string | null; to: string; startedAt: string }) {
  const state = updateState()
  write(stateFile(), JSON.stringify({ ...(state?.to === m.to ? state : { startedAt: m.startedAt, starts: 0 }), state: 'failed', from: m.from, to: m.to, reason: 'restored' }))
}
const QUIET_MS = 2_000 // requests that began before maintenance get this long to finish before the backup's snapshot is taken

// No lodge data is sent: these are plain downloads of public files.
async function download(url: string, limit: number): Promise<Buffer> {
  const response = await fetch(url, { cache: 'no-store', headers: { 'user-agent': 'Akrogon' }, signal: AbortSignal.timeout(90_000), redirect: 'manual' }).catch(() => { throw failure('UNREACHABLE') })
  // The download site answers these files itself. A redirect, to plain http or to a private address, is refused and its target never asked.
  if (response.status >= 300 && response.status < 400) throw failure('REDIRECTED')
  if (response.status === 404) throw failure('NOT_PUBLISHED')
  if (!response.ok || !response.body) throw failure('UNREACHABLE')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > limit) throw failure('TOO_LARGE')
      parts.push(part)
    }
  } catch (error) { throw (error as { code?: string }).code === 'TOO_LARGE' ? error : failure('UNREACHABLE') }
  return Buffer.concat(parts)
}

async function latest(): Promise<Manifest | null> {
  const { channel, url } = settings()
  const feed = channel === 'preview' ? 'download/preview/latest.json' : 'latest/download/latest.json'
  let file: Buffer
  try { file = await download(`${url}/${feed}`, 100_000) } catch (error) {
    if ((error as { code?: string }).code === 'NOT_PUBLISHED') return null
    throw error
  }
  let manifest: Manifest
  try {
    const { signed, signature } = JSON.parse(file.toString('utf8')) as { signed: string; signature: string }
    const key = createPublicKey(readFileSync(path.join(releaseFolder(), 'release-key.pem')))
    if (!verify(null, Buffer.from(signed), key, Buffer.from(signature, 'base64'))) throw failure('BAD_SIGNATURE')
    manifest = JSON.parse(signed) as Manifest
  } catch { throw failure('BAD_SIGNATURE') }
  // A preview must not be passed off as a stable release.
  if (!VERSION.test(manifest.version) || (channel === 'stable' && manifest.channel !== 'stable')) throw failure('BAD_SIGNATURE')
  return newer(manifest.version, currentVersion()) ? manifest : null
}

function describe(manifest: Manifest): Available {
  const own = readJson<{ migrations: string[] }>(path.join(releaseFolder(), 'release.json'))?.migrations ?? []
  return { version: manifest.version, notes: manifest.notes, released: manifest.released, changesDatabase: manifest.migrations.some((name) => !own.includes(name)), bytes: manifest.size }
}

/** Looks for a newer signed release and keeps the answer. Throws SWITCHED_OFF when updates are off; other faults are recorded in the result. */
export async function checkForUpdate(): Promise<Check> {
  if (settings().channel === 'off') throw failure('SWITCHED_OFF')
  const at = new Date().toISOString()
  let check: Check
  try {
    const manifest = await latest()
    check = { at, available: manifest && describe(manifest) }
  } catch (error) { check = { at, available: null, error: (error as { code?: string }).code ?? 'FAILED' } }
  write(checkFile(), JSON.stringify(check))
  return check
}

/** Takes a lock by making a folder. Throws IN_PROGRESS unless the old one is over 15 minutes old. */
export function lock(folder: string) {
  mkdirSync(releases(), { recursive: true })
  try { mkdirSync(folder) } catch {
    // Left behind by a process the host stopped.
    if (Date.now() - (statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 15 * 60_000) throw failure('IN_PROGRESS')
    rmSync(folder, { recursive: true, force: true })
    try { mkdirSync(folder) } catch { throw failure('IN_PROGRESS') }
  }
}

// Callers check permission first. `version` is the one the person was shown.
// `automatic`: the scheduled task is installing. A release that changes the database is installed the same way, and the marker says the
// scheduled task also applies it (src/modules/updates/scheduled.ts).
/** Installs the version the person was shown. Refuses with SWITCHED_OFF, IN_MAINTENANCE, RESTART_NEEDED, CHANGED, NODE_TOO_OLD, NEEDS_PERSON, DISK_FULL, BAD_SIGNATURE, BAD_DOWNLOAD and others. Undoes the switch on any failure. */
export async function installUpdate(version: string, { automatic = false } = {}): Promise<void> {
  if (settings().channel === 'off') throw failure('SWITCHED_OFF')
  if (!process.env.AKROGON_RELEASE) throw failure('SWITCHED_OFF') // started without the launcher, which could not go back
  const incoming = installLock()
  lock(incoming)
  const pointer = path.join(home(), 'current.txt')
  let undo: (() => void) | undefined
  let attempt: string | undefined, stopBeat: (() => void) | undefined
  try {
    // After the lock, not before: a restore of a chosen backup holds the same lock until its marker exists, so one of the two sees the other.
    if (settle()) throw failure('IN_MAINTENANCE') // an unfinished migration, or another update, owns the site
    // Null: no pointer yet, so the first release is running. In a deploy slot that one is beside the launcher.
    const pointed = existsSync(pointer) ? readFileSync(pointer, 'utf8').trim() : null
    if (pointed && pointed !== currentVersion()) throw failure('RESTART_NEEDED') // already switched: this is the old process
    const from = pointed ?? (existsSync(path.join(home(), 'server.js')) ? null : currentVersion())
    for (const name of readdirSync(releases())) if (VERSION.test(name) && name !== currentVersion()) rmSync(path.join(releases(), name), { recursive: true, force: true })

    const manifest = await latest()
    if (!manifest || manifest.version !== version) throw failure('CHANGED')
    if (newer(manifest.node, process.versions.node)) throw failure('NODE_TOO_OLD')
    const changesDatabase = describe(manifest).changesDatabase
    const { bavail, bsize } = statfsSync(home())
    if (bavail * bsize < manifest.size * 20) throw failure('DISK_FULL')

    const zip = await download(`${settings().url}/download/v${version}/akrogon-${version}.zip`, manifest.size)
    if (createHash('sha256').update(zip).digest('hex') !== manifest.sha256) throw failure('BAD_DOWNLOAD')
    const unpacked = path.join(incoming, version)
    unzip(zip, `akrogon/releases/${version}/`, unpacked)
    if (!existsSync(path.join(unpacked, 'server.js')) || readJson<{ version: string }>(path.join(unpacked, 'package.json'))?.version !== version) throw failure('BAD_DOWNLOAD')

    // A release that changes the database is installed in maintenance, after a checked backup made by this release, whose tables match the
    // database. The new release applies the changes later, when a person says so (or the scheduled task, if it installed this one).
    if (changesDatabase) {
      const applied = await appliedMigrations() // first: an unreachable database leaves no trace
      attempt = enter(from, version, applied).id
      stopBeat = beat(attempt)
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS))
      if (applied.length) change(attempt, { backup: await createBackup(UPDATE_LIMIT_MS) }, ['preparing']) // an empty database has nothing to lose
    }
    // With two releases and no pointer the launcher cannot choose and the site stays down, so the pointer exists before the second one does.
    if (from && !pointed) write(pointer, from)
    renameSync(unpacked, path.join(releases(), version))
    // The launcher is outside the releases. This version's own copy takes over now, so launcher fixes arrive without an upload.
    for (const name of ['app.js', 'app.cjs']) if (existsSync(path.join(home(), name))) write(path.join(home(), name), readFileSync(path.join(releaseFolder(), 'launcher.js'), 'utf8'))
    const state: State = { state: 'pending', from, to: version, startedAt: new Date().toISOString(), starts: 0 }
    undo = () => { if (pointed ?? from) write(pointer, (pointed ?? from)!); else rmSync(pointer, { force: true }); rmSync(stateFile(), { force: true }) }
    if (attempt) change(attempt, { state: 'prepared', ...(automatic ? { automatic: true } : {}) }, ['preparing']) // before the switch: a prepared file with the pointer still at `from` is cleared by settle()
    write(stateFile(), JSON.stringify(state))
    write(pointer, version)
    mkdirSync(path.join(home(), 'tmp'), { recursive: true })
    writeFileSync(path.join(home(), 'tmp', 'restart.txt'), state.startedAt)
  } catch (error) {
    undo?.()
    if (attempt) leave(attempt, ['preparing', 'prepared'])
    const { code } = error as { code?: string }
    throw code === 'ENOSPC' || code === 'EDQUOT' ? failure('DISK_FULL') : error
  } finally { stopBeat?.(); rmSync(incoming, { recursive: true, force: true }) }
}

// Puts the previous release back while the site is still `prepared`: no migration has begun, so the database is as the backup has it.
// It holds the migration lock and reads the state again inside it, so it can never overlap "Apply": that holds the same lock while it
// checks the backup (minutes), and a cancel then is refused with MIGRATION_IN_PROGRESS. If the database cannot be reached the lock cannot
// be taken; then it goes on only when nobody has beaten the heartbeat for 90 seconds (a live "Apply" beats every 5), so the site is not
// kept closed for ever by a broken database, and a frozen "Apply" that wakes up later finds its marker gone and writes nothing.
// Callers check permission first.
/** Goes back to the previous release. Throws UNFINISHED, LOST, MIGRATION_IN_PROGRESS or DATABASE_UNREACHABLE. */
export async function cancelUpdate() {
  const back = () => {
    const m = settle()
    if (m?.state !== 'prepared' || m.to === m.from) throw failure('UNFINISHED')
    const pointer = path.join(home(), 'current.txt'), state = updateState()
    if (m.from) write(pointer, m.from); else rmSync(pointer, { force: true })
    if (state) write(stateFile(), JSON.stringify({ ...state, state: 'failed', reason: 'cancelled' }))
    mkdirSync(path.join(home(), 'tmp'), { recursive: true })
    writeFileSync(path.join(home(), 'tmp', 'restart.txt'), new Date().toISOString())
    if (!leave(m.id, ['prepared'])) throw failure('LOST')
  }
  let locked = false
  try { await exclusive('MIGRATION_IN_PROGRESS', async () => { locked = true; back() }) } catch (error) {
    if (locked || (error as { code?: string }).code === 'MIGRATION_IN_PROGRESS') throw error
    const m = readMaintenance()
    if (!m || Date.now() - Date.parse(m.heartbeat) < STALE_MS) throw failure('DATABASE_UNREACHABLE')
    back()
  }
}

// From the scheduled task: checks once a day and, if the lodge chose it, installs, also a release that changes the database (Akrogon makes the
// checked backup itself). Never again one that failed here.
/** The cron tick's part: checks at most daily, installs only if the lodge chose automatic updates. Returns a short word for the log. */
export async function scheduledUpdate(): Promise<string> {
  const { channel, automatic } = settings()
  if (channel === 'off') return 'off'
  const last = lastCheck()
  if (last && Date.now() - Date.parse(last.at) < (last.error ? HOUR : 24 * HOUR)) return 'checked recently'
  const { available, error } = await checkForUpdate()
  if (error) return error
  if (!available) return 'up to date'
  const state = updateState()
  if (!automatic || readMaintenance() || (state?.state === 'failed' && state.to === available.version)) return 'available'
  try {
    await installUpdate(available.version, { automatic: true })
    return 'installing'
  } catch (failed) {
    const code = (failed as { code?: string }).code ?? 'FAILED'
    write(checkFile(), JSON.stringify({ at: new Date().toISOString(), available, error: code } satisfies Check)) // shown on the Updates page
    return code
  }
}

// The same folder that keeps two updates from running at once also keeps an update and a restore of a chosen backup apart (the restore holds it
// until its maintenance marker exists, and installUpdate() looks at the marker only after taking it). Returns the way to let go.
/** Takes the install lock for a restore of a chosen backup. */
export function takeInstallLock(): () => void {
  const folder = installLock()
  lock(folder)
  return () => rmSync(folder, { recursive: true, force: true })
}
