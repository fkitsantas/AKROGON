import 'server-only'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { shared } from '../../platform/config'
import { audited } from '../audit/service'
import { recoveryActor } from '../offices/guard'
import { ensureUser, normaliseEmail } from './service'
import { startSession } from './session'

// The recovery file (docs/authentication-and-permissions.md) replaces email as the way a sign-in code reaches a person, and does nothing else:
// it gives nobody an office. Its secrecy is access to the shared folder, which whoever can read config.json already has.
//   shared/recover        made by the person: the first line is the address that may sign in.
//   shared/recover-code   made by Akrogon when the person presses the button on the sign-in page: the code, then the address.
// Provisional until the owner confirms it (roadmap, decision a).
export const CODE_LIFE_MS = 15 * 60_000
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 32 letters and digits that cannot be mistaken for each other
const LENGTH = 24 // 120 random bits, so there is nothing to count or lock
const ask = () => path.join(shared(), 'recover')
const codeFile = () => path.join(shared(), 'recover-code')
const normal = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '')
const gone = (file: string) => { try { unlinkSync(file) } catch { /* already gone */ } }
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

// Reads a small regular file without following a link in its place.
function readSmall(file: string): string | null {
  let fd: number
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW) } catch { return null }
  try {
    if (!fstatSync(fd).isFile()) return null
    const buffer = Buffer.alloc(1024)
    return buffer.subarray(0, readSync(fd, buffer, 0, 1024, 0)).toString('utf8')
  } finally { closeSync(fd) }
}

// Always the same outcome for the caller. A press while an unexpired code exists changes nothing, so a stranger's press does no harm.
export function claimRecoveryFile(): void {
  try {
    const existing = lstatSync(codeFile(), { throwIfNoEntry: false })
    if (existing && Date.now() - existing.mtimeMs < CODE_LIFE_MS) return
    if (existing) gone(codeFile()) // expired: replaced
    const claimed = `${ask()}.claimed.${randomBytes(6).toString('hex')}` // an atomic rename: of several presses, one gets the file
    try { renameSync(ask(), claimed) } catch { return }
    const email = normaliseEmail(readSmall(claimed)?.split(/\r?\n/)[0])
    if (!email) return gone(claimed)
    const code = Array.from(randomBytes(LENGTH), (byte) => ALPHABET[byte & 31]).join('')
    // Exclusive create, and a link at that name is never followed.
    let fd: number
    try { fd = openSync(codeFile(), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600) } catch {
      try { renameSync(claimed, ask()) } catch { gone(claimed) }
      return
    }
    try { writeSync(fd, `${code.match(/.{4}/g)!.join('-')}\n${email}\n`) } finally { closeSync(fd) }
    gone(claimed)
  } catch (error) { console.error('The recovery file could not be used:', (error as NodeJS.ErrnoException).code ?? (error as Error).name) }
}

// Single use: the file is renamed first, and the one request whose rename works is the one that signs in.
export async function redeemRecoveryCode(entered: unknown): Promise<{ token: string; expiresAt: Date } | null> {
  if (typeof entered !== 'string') return null
  const typed = normal(entered)
  if (typed.length !== LENGTH) return null
  const stat = lstatSync(codeFile(), { throwIfNoEntry: false })
  if (!stat?.isFile()) return null
  if (Date.now() - stat.mtimeMs >= CODE_LIFE_MS) { gone(codeFile()); return null }
  const [first = '', second = ''] = (readSmall(codeFile()) ?? '').split(/\r?\n/)
  const real = Buffer.from(normal(first)), given = Buffer.from(typed)
  if (real.length !== given.length || !timingSafeEqual(real, given)) return null
  const email = normaliseEmail(second)
  if (!email) return null
  // The database work comes first: if it fails, the code is still there. The rename decides the winner of several requests at once.
  const user = await ensureUser(email)
  const used = `${codeFile()}.used.${randomBytes(6).toString('hex')}`
  try { renameSync(codeFile(), used) } catch (error) { if (missing(error)) return null; throw error }
  gone(used)
  await audited(recoveryActor(user), async () => ({ result: null, entry: { action: 'auth.recovery.used', recordType: 'user', recordId: user.id } }))
  return startSession(user.id)
}
