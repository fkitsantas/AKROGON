import 'server-only'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { config, home, shared } from './config'
import { unzip } from './unzip'

// Trust comes from the signature, not from GitHub or the network: the private key is never kept there.
type Manifest = { version: string; channel: 'stable' | 'preview'; sha256: string; size: number; node: string; migrations: string[]; notes: string; released: string }
// launcher/app.js marks this done once `to` answers a request, or goes back to `from` if it cannot.
type State = { state: 'pending' | 'done' | 'failed'; from: string | null; to: string; startedAt: string; starts: number; firstStart?: number; quiet?: boolean; reason?: string }
export type Available = { version: string; notes: string; released: string; changesDatabase: boolean }
export type Check = { at: string; available: Available | null; error?: string }

const HOUR = 3600_000
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/
export const currentVersion = () => process.env.AKROGON_VERSION ?? '0.0.0'
const releaseFolder = () => process.env.AKROGON_RELEASE ?? process.cwd()
const releases = () => path.join(home(), 'releases')
const stateFile = () => path.join(home(), 'update.json')
const checkFile = () => path.join(shared(), 'update-check.json')

const failure = (code: string) => Object.assign(new Error(code), { code })
const readJson = <T>(file: string): T | null => { try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null } }
function write(file: string, text: string) {
  const temporary = `${file}.${randomUUID()}`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}
export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]]
  const i = x.findIndex((n, index) => n !== y[index])
  return i >= 0 && x[i]! > y[i]!
}

export const settings = () => ({ channel: 'stable' as const, automatic: false, url: 'https://github.com/fkitsantas/AKROGON/releases', ...config().updates })
export const lastCheck = () => readJson<Check>(checkFile())
export const updateState = () => readJson<State>(stateFile())

// No lodge data is sent: these are plain downloads of public files.
async function download(url: string, limit: number): Promise<Buffer> {
  const response = await fetch(url, { cache: 'no-store', headers: { 'user-agent': 'Akrogon' }, signal: AbortSignal.timeout(90_000) }).catch(() => { throw failure('UNREACHABLE') })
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
  return { version: manifest.version, notes: manifest.notes, released: manifest.released, changesDatabase: manifest.migrations.some((name) => !own.includes(name)) }
}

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

function lock(folder: string) {
  mkdirSync(releases(), { recursive: true })
  try { mkdirSync(folder) } catch {
    // Left behind by a process the host stopped.
    if (Date.now() - (statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 15 * 60_000) throw failure('IN_PROGRESS')
    rmSync(folder, { recursive: true, force: true })
    try { mkdirSync(folder) } catch { throw failure('IN_PROGRESS') }
  }
}

// Callers check permission first. `version` is the one the person was shown.
export async function installUpdate(version: string, databaseBackedUp: boolean): Promise<void> {
  if (settings().channel === 'off') throw failure('SWITCHED_OFF')
  if (!process.env.AKROGON_RELEASE) throw failure('SWITCHED_OFF') // started without the launcher, which could not go back
  const incoming = path.join(releases(), '.incoming')
  lock(incoming)
  const pointer = path.join(home(), 'current.txt')
  let undo: (() => void) | undefined
  try {
    // Null: no pointer yet, so the first release is running. In a deploy slot that one is beside the launcher.
    const pointed = existsSync(pointer) ? readFileSync(pointer, 'utf8').trim() : null
    if (pointed && pointed !== currentVersion()) throw failure('RESTART_NEEDED') // already switched: this is the old process
    const from = pointed ?? (existsSync(path.join(home(), 'server.js')) ? null : currentVersion())
    for (const name of readdirSync(releases())) if (VERSION.test(name) && name !== currentVersion()) rmSync(path.join(releases(), name), { recursive: true, force: true })

    const manifest = await latest()
    if (!manifest || manifest.version !== version) throw failure('CHANGED')
    if (newer(manifest.node, process.versions.node)) throw failure('NODE_TOO_OLD')
    if (describe(manifest).changesDatabase && !databaseBackedUp) throw failure('BACKUP_FIRST')
    const { bavail, bsize } = statfsSync(home())
    if (bavail * bsize < manifest.size * 20) throw failure('DISK_FULL')

    const zip = await download(`${settings().url}/download/v${version}/akrogon-${version}.zip`, manifest.size)
    if (createHash('sha256').update(zip).digest('hex') !== manifest.sha256) throw failure('BAD_DOWNLOAD')
    const unpacked = path.join(incoming, version)
    unzip(zip, `akrogon/releases/${version}/`, unpacked)
    if (!existsSync(path.join(unpacked, 'server.js')) || readJson<{ version: string }>(path.join(unpacked, 'package.json'))?.version !== version) throw failure('BAD_DOWNLOAD')

    renameSync(unpacked, path.join(releases(), version))
    // The launcher is outside the releases. This version's own copy takes over now, so launcher fixes arrive without an upload.
    for (const name of ['app.js', 'app.cjs']) if (existsSync(path.join(home(), name))) write(path.join(home(), name), readFileSync(path.join(releaseFolder(), 'launcher.js'), 'utf8'))
    const state: State = { state: 'pending', from, to: version, startedAt: new Date().toISOString(), starts: 0 }
    undo = () => { if (pointed) write(pointer, pointed); else rmSync(pointer, { force: true }); rmSync(stateFile(), { force: true }) }
    write(stateFile(), JSON.stringify(state))
    write(pointer, version)
    mkdirSync(path.join(home(), 'tmp'), { recursive: true })
    writeFileSync(path.join(home(), 'tmp', 'restart.txt'), state.startedAt)
  } catch (error) {
    undo?.()
    const { code } = error as { code?: string }
    throw code === 'ENOSPC' || code === 'EDQUOT' ? failure('DISK_FULL') : error
  } finally { rmSync(incoming, { recursive: true, force: true }) }
}

// From the scheduled task: checks once a day and, if the lodge chose it, installs. Never a release that changes
// the database (a person must back up first), and never again one that failed here.
export async function scheduledUpdate(): Promise<string> {
  const { channel, automatic } = settings()
  if (channel === 'off') return 'off'
  const last = lastCheck()
  if (last && Date.now() - Date.parse(last.at) < (last.error ? HOUR : 24 * HOUR)) return 'checked recently'
  const { available, error } = await checkForUpdate()
  if (error) return error
  if (!available) return 'up to date'
  const state = updateState()
  if (!automatic || available.changesDatabase || (state?.state === 'failed' && state.to === available.version)) return 'available'
  try {
    await installUpdate(available.version, false)
    return 'installing'
  } catch (failed) {
    const code = (failed as { code?: string }).code ?? 'FAILED'
    write(checkFile(), JSON.stringify({ at: new Date().toISOString(), available, error: code } satisfies Check)) // shown on the Updates page
    return code
  }
}
