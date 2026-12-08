import 'server-only'
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { shared } from './config'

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
