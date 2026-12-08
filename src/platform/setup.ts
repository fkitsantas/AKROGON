import 'server-only'
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readdirSync, readSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { home, parseSecret, shared } from './config'
import { hostPattern } from './hosts'

// Setup mode (docs/deployment-strategy.md, "Installation"). Nothing is remembered here: Next loads this module twice per process, and
// every answer is read from the files each time.
const configFile = () => path.join(shared(), 'config.json')
const keysFile = () => path.join(shared(), 'keys.json')
const codeFile = () => path.join(shared(), 'setup-code.txt')
const absent = (file: string) => { try { lstatSync(file); return false } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' } }

// A new copy has neither settings nor keys. Settings that are damaged or unreadable, or keys without settings, are not a new copy: they
// stay a 500, as before, and nothing may be set up over them.
export const setupMode = () => absent(configFile()) && absent(keysFile())

// The setup code (docs/security-model.md, "Stranger claims a new installation"): 128 bits in shared/setup-code.txt, made like keys.json
// (private temporary file, then a link), so many first requests make one code and nobody ever sees half a file. It is never shown,
// logged or sent. No counter: 128 bits cannot be guessed, and a counter would let a stranger lock the owner out.
const CODE = /^[0-9a-f]{32}$/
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
export function ensureSetupCode(): string {
  const existing = readSetupCode()
  if (existing) return existing
  const file = codeFile()
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  const fd = openSync(temporary, 'wx', 0o600)
  try { writeSync(fd, randomBytes(16).toString('hex') + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
  try { linkSync(temporary, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error } finally { unlinkSync(temporary) }
  chmodSync(file, 0o600)
  const made = readSetupCode()
  if (!made) throw new Error(`${file} is damaged. Delete it and open the setup page again`) // never replaced silently
  return made
}
export function removeSetupCode(): void {
  try { unlinkSync(codeFile()) } catch { /* already gone */ }
}

// The web address (docs/deployment-strategy.md): the one this very request came to, and nothing a person or a header merely claims. The
// address must be the Host, pass the same pattern config.json is checked with, and x-forwarded-host must be absent or the same.
// Links are never built from it: it is only compared and then saved.
export function ownAddress(host: string | null, forwarded: string | null): string | null {
  const own = (host ?? '').toLowerCase().replace(/\.(?=:\d+$|$)/, '')
  if (!own || own.includes(',') || !hostPattern.test(own)) return null
  if (forwarded !== null && forwarded.toLowerCase().replace(/\.(?=:\d+$|$)/, '') !== own) return null
  return own
}

// The database form (docs/deployment-strategy.md: entered once over HTTPS, written with mode 0600, never sent back).
export type DatabaseFields = { server: string; host: string; port: string; name: string; user: string; password: string }
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/
const PLAIN = /^[^\p{Cc}]+$/u
export function databaseUrl(f: DatabaseFields): { server: 'mysql' | 'postgres'; url: string; values: Omit<DatabaseFields, 'password'> } | { error: string } {
  const server = f.server === 'postgres' ? 'postgres' : f.server === 'mysql' ? 'mysql' : null
  const host = f.host.trim().toLowerCase()
  const port = Number(f.port.trim() || (server === 'postgres' ? 5432 : 3306))
  const values = { server: server ?? 'mysql', host: f.host.trim(), port: f.port.trim(), name: f.name.trim(), user: f.user.trim() }
  if (!server) return { error: 'Choose the kind of database.' }
  if (!HOST.test(host)) return { error: 'The database server name is not valid. It is usually localhost.' }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'The port must be a number from 1 to 65535.' }
  if (!values.name || values.name.length > 64 || !PLAIN.test(values.name)) return { error: 'Enter the name of the database, up to 64 characters.' }
  if (!values.user || values.user.length > 80 || !PLAIN.test(values.user)) return { error: 'Enter the database user name, up to 80 characters.' }
  if (f.password.length > 200 || !PLAIN.test(f.password || 'x')) return { error: 'The password is too long, or has a character that is not allowed.' }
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
// A later change (the email settings): every other key stays as it is, including keys this release does not know. Atomic: temporary, fsync, rename, fsync of the folder.
export function changeConfig(change: (raw: Record<string, unknown>) => void): void {
  const file = path.join(shared(), 'config.json')
  const raw = parseSecret(file) as Record<string, unknown>
  change(raw)
  const temporary = writeTemporary(file, JSON.stringify(raw, null, 2))
  try { renameSync(temporary, file) } catch (error) { rmSync(temporary, { force: true }); throw error }
  syncFolder(file)
}

// "System checks" (docs/product-requirements.md P1). Nothing here contacts another server. Each failure says what to do.
export type Check = { name: string; ok: boolean; text: string; fix: string }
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
