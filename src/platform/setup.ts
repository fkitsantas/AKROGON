// Server only. Setup mode and the first-run files: the setup code, the setup-done mark, the first config.json, and the system checks. The setup pages decide
// who may use them (the code); this file never trusts a header for the web address. Everything is read from files each time: nothing is kept in memory.

import 'server-only'
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, constants, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'
import { home, parseSecret, shared } from './config'
import { hostPattern } from './hosts'

// Setup mode (docs/deployment-strategy.md, "Installation"). Nothing is remembered here: Next loads this module twice per process, and
// every answer is read from the files each time.
const configFile = () => path.join(shared(), 'config.json')
const keysFile = () => path.join(shared(), 'keys.json')
const codeFile = () => path.join(shared(), 'setup-code.txt')
const absent = (file: string) => { try { lstatSync(file); return false } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' } }

// A new copy has neither settings nor keys, and a shared folder that holds nothing but what a fresh release ships (config.example.json),
// the setup code and its temporary copies, and the dot files that a hosting panel or macOS leaves behind. Anything else (backups, update or
// maintenance files, recover files, a file nobody here knows) means this is not a new installation: a 500 as before, so that the launcher
// still goes back from an update that lost its shared folder (the launcher makes an empty one, which has no config.example.json).
// Settings that are damaged or unreadable, or keys without settings, are not a new copy either.
// A deployed slot never starts in setup mode: the deploy script uploads the settings first.
const FRESH = /^(config\.example\.json|(setup-code\.txt|config\.json)(\.\d+\.[0-9a-f]{8})?|\..*)$/
/** True only for a fresh copy: no settings, no keys, no done marker, and a shared folder with nothing but what a release ships. */
export function setupMode(): boolean {
  if (!absent(configFile()) || !absent(keysFile()) || existsSync(doneFile())) return false
  let names: string[]
  try { names = readdirSync(shared()) } catch { return false }
  if (!names.every((name) => FRESH.test(name))) return false
  return names.includes('config.example.json')
}

// Closed for good: written after the first Administrator's transaction has committed, and before the code is deleted. While it exists,
// setup is closed without asking the database, so an emptied database or an older backup does not reopen it. Deleting it by hand, in the
// hosting account, is the deliberate way to start again. No secret is in it.
const doneFile = () => path.join(shared(), 'setup-done')
/** True once the first Administrator exists: setup is closed for good (see the note above). */
export const setupDone = () => existsSync(doneFile())
/** Writes shared/setup-done, after the first Administrator's transaction has committed. Linked into place, so a second call changes nothing. */
export function markSetupDone(): void {
  const file = doneFile()
  const temporary = writeTemporary(file, `${new Date().toISOString()}\n`)
  try { linkSync(temporary, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error } finally { unlinkSync(temporary) }
  syncFolder(file)
}

// The setup code (docs/security-model.md, "Stranger claims a new installation"): 128 bits in shared/setup-code.txt, made like keys.json
// (private temporary file, then a link), so many first requests make one code and nobody ever sees half a file. It is never shown,
// logged or sent. No counter: 128 bits cannot be guessed, and a counter would let a stranger lock the owner out.
const CODE = /^[0-9a-f]{32}$/
/** The setup code, or null when there is none or it cannot be read as a code. Read on every request; never logged or sent. */
export function readSetupCode(): string | null {
  let fd: number
  try { fd = openSync(codeFile(), constants.O_RDONLY | constants.O_NOFOLLOW) } catch { return null }
  try {
    if (!fstatSync(fd).isFile()) return null
    const buffer = Buffer.alloc(64)
    const text = buffer.subarray(0, readSync(fd, buffer, 0, 64, 0)).toString('utf8').trim()
    return CODE.test(text) ? text : null
  } finally { closeSync(fd) }
}
/** Returns the setup code, making it once if none exists. Never replaces a code that is already there. */
export function ensureSetupCode(): string {
  const existing = readSetupCode()
  if (existing) return existing
  const file = codeFile()
  sweep(file)
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  const fd = openSync(temporary, 'wx', 0o600)
  try { writeSync(fd, randomBytes(16).toString('hex') + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
  try { linkSync(temporary, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error } finally { unlinkSync(temporary) }
  chmodSync(file, 0o600)
  const made = readSetupCode()
  if (!made) throw new Error(`${file} is damaged. Delete it and open the setup page again`) // never replaced silently
  return made
}
/** Deletes the setup code, once setup no longer needs it. Already gone is not an error. */
export function removeSetupCode(): void {
  try { unlinkSync(codeFile()) } catch { /* already gone */ }
}

// The web address (docs/deployment-strategy.md): the one this very request came to, and nothing a person or a header merely claims. The
// address must be the Host, pass the same pattern config.json is checked with, and x-forwarded-host must be absent or the same.
// Links are never built from it: it is only compared and then saved.
/** The address this request came to, if it can be trusted as the lodge's: the Host must pass the host pattern and X-Forwarded-Host must agree. Otherwise null. */
export function ownAddress(host: string | null, forwarded: string | null, proxied = false): string | null {
  const own = (host ?? '').toLowerCase().replace(/\.(?=:\d+$|$)/, '')
  if (!own || own.includes(',') || !hostPattern.test(own)) return null
  if (forwarded !== null && forwarded.toLowerCase().replace(/\.(?=:\d+$|$)/, '') !== own) return null
  // localhost, a number, or a port is the computer's own address or the one a proxy uses inside. A lodge's website has none of them, so it is
  // taken only when nothing stands in front of this request: a host that does not pass on the website's address would be saved wrongly.
  if (proxied && (/^localhost(:\d+)?$/.test(own) || /^\d+(\.\d+){3}(:\d+)?$/.test(own) || /:\d+$/.test(own))) return null
  return own
}
// The same address with and without www: people type both, and an address that is not listed is refused. Both are the owner's own.
/** The address with its www twin, because people type both. */
export const withTwin = (address: string) => /^(localhost|\d+(\.\d+){3})?(:\d+)?$/.test(address) || address.includes(':') || !address.includes('.') ? [address]
  : [address, address.startsWith('www.') ? address.slice(4) : `www.${address}`]
// True when the visitor is not on this computer: a proxy or tunnel in front names them (a visitor on the same computer names a loopback address or nothing).
const loopback = (value: string) => /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/.test(value.trim().replace(/^\[|\]$/g, ''))
/** True when a proxy or tunnel stands in front of this request: a forwarded header names a visitor who is not on this computer. */
export const behindProxy = (h: Headers) => h.has('forwarded') || ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip'].some((name) => { const first = h.get(name)?.split(',')[0]; return first !== undefined && !loopback(first) })

// The database form (docs/deployment-strategy.md: entered once over HTTPS, written with mode 0600, never sent back).
/** The database form as typed. */
export type DatabaseFields = { server: string; host: string; port: string; name: string; user: string; password: string }
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/
const PLAIN = /^[^\p{Cc}]+$/u
/**
 * Checks the database form and builds the connection URL. Returns the values to save (never the password) or the first field's error, in words,
 * with the field's name for the form. Nothing is connected to here; the caller tests the connection.
 */
export function databaseUrl(f: DatabaseFields): { server: 'mysql' | 'postgres'; url: string; values: Omit<DatabaseFields, 'password'> } | { error: string; field: string } {
  const server = f.server === 'postgres' ? 'postgres' : f.server === 'mysql' ? 'mysql' : null
  const host = f.host.trim().toLowerCase()
  const port = Number(f.port.trim() || (server === 'postgres' ? 5432 : 3306))
  const values = { server: server ?? 'mysql', host: f.host.trim(), port: f.port.trim(), name: f.name.trim(), user: f.user.trim() }
  if (!server) return { error: 'Choose the kind of database.', field: 'server' }
  if (!HOST.test(host)) return { error: 'The database server name is not valid. It is usually localhost.', field: 'host' }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'The port must be a number from 1 to 65535.', field: 'port' }
  if (!values.name || values.name.length > 64 || !PLAIN.test(values.name)) return { error: 'Enter the name of the database, up to 64 characters.', field: 'dbname' }
  if (!values.user || values.user.length > 80 || !PLAIN.test(values.user)) return { error: 'Enter the database user name, up to 80 characters.', field: 'user' }
  if (!f.password || f.password.length > 200 || !PLAIN.test(f.password)) return { error: 'Enter the password of the database user (up to 200 characters).', field: 'password' }
  const part = encodeURIComponent
  return { server, values: { ...values, port: String(port) }, url: `${server === 'postgres' ? 'postgres' : 'mysql'}://${part(values.user)}:${part(f.password)}@${host}:${port}/${part(values.name)}` }
}

function syncFolder(file: string) {
  const folder = openSync(path.dirname(file), 'r')
  try { fsyncSync(folder) } finally { closeSync(folder) }
}
// A process killed between its temporary file and the final step leaves the copy behind, with a password in it. It is removed at the next write.
function sweep(file: string) {
  const prefix = `${path.basename(file)}.`
  for (const name of readdirSync(path.dirname(file))) {
    const old = path.join(path.dirname(file), name)
    if (name.startsWith(prefix) && /^\d+\.[0-9a-f]{8}$/.test(name.slice(prefix.length)) && Date.now() - (statSync(old, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 60_000) rmSync(old, { force: true })
  }
}
function writeTemporary(file: string, text: string): string {
  sweep(file)
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  const fd = openSync(temporary, 'wx', 0o600)
  try { writeSync(fd, text); fsyncSync(fd) } finally { closeSync(fd) }
  return temporary
}
// The first write of config.json never replaces a file: it is linked into place, which fails if the file exists. Of two people at once,
// one wins and the other is told. Whole or absent, never half.
/** Writes config.json only if none exists: 'exists' tells the caller another person got there first. */
export function writeFirstConfig(value: object): 'written' | 'exists' {
  const file = path.join(shared(), 'config.json')
  const temporary = writeTemporary(file, JSON.stringify(value, null, 2))
  try { linkSync(temporary, file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists'
    throw error
  } finally { unlinkSync(temporary) }
  syncFolder(file)
  return 'written'
}
// A later change (the email settings, automatic updates): every other key stays as it is, including keys this release does not know. Atomic: temporary,
// fsync, rename, fsync of the folder. Read, change and rename happen under an exclusive lock file (created with 'wx', which only one process can do),
// so two writers, even in two processes, both land. A lock older than 30 seconds belongs to a process that died and is taken over.
const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 10_000
const tokenOf = (file: string) => { try { return readFileSync(file, 'utf8') } catch { return null } }
// The lock holds a token of its own, put there in the same step that creates it (a hard link of a finished file), so a reader never sees it empty.
// A stale one is moved to a unique name first and removed only if it still holds the token that was seen to be stale: a waiter that was slow
// cannot remove the fresh lock somebody else took meanwhile (it finds another token, puts nothing back, and tries again).
function takeLock(lock: string): string {
  const token = randomBytes(16).toString('hex')
  const give = Date.now() + LOCK_WAIT_MS
  for (;;) {
    const mine = `${lock}.${process.pid}.${randomBytes(4).toString('hex')}`
    writeFileSync(mine, token, { mode: 0o600, flag: 'wx' })
    try { linkSync(mine, lock); return token } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    } finally { rmSync(mine, { force: true }) }
    const seen = tokenOf(lock)
    if (seen !== null && Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > LOCK_STALE_MS) {
      const moved = `${lock}.stale.${randomBytes(8).toString('hex')}`
      try { renameSync(lock, moved) } catch { continue }
      // Another token: a fresh lock was moved by mistake. Give it back if the name is still free (the link fails if somebody has locked since).
      if (tokenOf(moved) !== seen) try { linkSync(moved, lock) } catch { /* taken again: that holder's own check at the end copes */ }
      rmSync(moved, { force: true })
      continue
    }
    if (Date.now() > give) throw Object.assign(new Error('CONFIG_BUSY'), { code: 'CONFIG_BUSY' })
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25) // a synchronous wait: this function is synchronous
  }
}
/** Applies `change` to config.json under the lock, keeping every other key. Throws CONFIG_BUSY if the lock is not free within 10 seconds. */
export function changeConfig(change: (raw: Record<string, unknown>) => void): void {
  const file = path.join(shared(), 'config.json')
  const lock = `${file}.lock`
  const token = takeLock(lock)
  try {
    const raw = parseSecret(file) as Record<string, unknown>
    change(raw)
    const temporary = writeTemporary(file, JSON.stringify(raw, null, 2))
    try { renameSync(temporary, file) } catch (error) { rmSync(temporary, { force: true }); throw error }
    syncFolder(file)
  } finally { if (tokenOf(lock) === token) rmSync(lock, { force: true }) } // a lock taken over from a slow holder is not removed by it
}

// "System checks" (docs/product-requirements.md P1). Nothing here contacts another server. Each failure says what to do.
/** One system check, with the words shown when it fails. */
export type Check = { name: string; ok: boolean; text: string; fix: string }
/** The checks of setup step 1: Node version, writable folders, HTTPS and free disk space. Each says what to fix; nothing is contacted. */
export function systemChecks(forwardedProto: string | null, host: string | null): Check[] {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
  const writable = (dir: string) => {
    const probe = path.join(dir, `.write-test-${randomBytes(4).toString('hex')}`)
    try { closeSync(openSync(probe, 'wx', 0o600)); return true } catch { return false } finally { rmSync(probe, { force: true }) }
  }
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '')
  const https = forwardedProto?.split(',')[0]?.trim() === 'https'
  let space: number | null = null
  try { const { bavail, bsize } = statfsSync(home()); space = bavail * bsize } catch { /* not every host can say */ }
  return [
    { name: 'Node.js version', ok: major > 22 || (major === 22 && minor >= 17), text: `Node.js ${process.versions.node} is running.`, fix: `Node.js ${process.versions.node} is too old. In cPanel open Setup Node.js App, choose Node.js 22.17 or newer (24 or 26 is better) for this website, save, and open this page again.` },
    { name: 'Folders Akrogon writes to', ok: writable(shared()) && writable(home()), text: 'Akrogon can write to its shared folder and its own folder.', fix: 'Akrogon cannot write to its own folders. In cPanel File Manager, check that the folder that holds this website, and the folder shared inside it, belong to your account and are not read-only. Then open this page again.' },
    { name: 'Secure connection (HTTPS)', ok: https || local, text: https ? 'You opened this page over HTTPS.' : 'This page is on your own computer, so HTTPS is not needed here.', fix: 'This page was not opened over HTTPS, so what you type could be read on its way. In cPanel open SSL/TLS Status, run AutoSSL for this domain, then open this page again starting with https://.' },
    ...(space !== null ? [{ name: 'Free disk space', ok: space >= 1024 ** 3, text: 'There is enough free space for backups and updates.', fix: 'Less than 1 GB is free. Delete files you do not need in cPanel File Manager, or ask your hosting company for more space.' }] : []),
  ]
}
