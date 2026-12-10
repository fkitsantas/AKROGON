import 'server-only'
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { raw } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { keys } from '../../platform/keys'
import { sendMail } from '../../platform/mail'
import { brandForMail } from '../lodge/service'
import { OfficeAssignment } from '../offices/entities'
import { Session, SignInChallenge, SignInGate, User } from './entities'
import { isKnown, KNOWN_EXTRA, knownValue } from './known'
import { isToken, sha256, startSession } from './session'

// Emailed codes (docs/authentication-and-permissions.md). Numbers marked provisional wait for the owner's confirmation (roadmap, decision 7).
export const CODE_MS = 10 * 60_000
export const ATTEMPTS = 5
export const GAP_MS = 60_000 // provisional: between two sends to one address
export const PER_ADDRESS = 5 // provisional: sends to one address in an hour
export const PER_INSTALLATION = 30 // provisional: in an hour, below the 40 an hour that shared hosts allow for mail
const HOUR_MS = 3600_000
const KEEP_MS = 24 * HOUR_MS // the hourly counts need rows for a full hour: they are deleted long after
export const MAX_ADDRESS = 120 // the history keeps the address as the name of the actor, in 120 characters

// One plain address: letters, digits and . _ + - ' & = only (some mail servers treat % ! | / specially); no spaces, quotes, comments, line breaks or non-ASCII, so nothing can add a header or a second recipient.
const LOCAL = /^[a-z0-9_+&'=-]+(?:\.[a-z0-9_+&'=-]+)*$/
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
/**
 * Trimmed, lower-case address, or null when it is not one plain address (see the rule above). Used before any address is stored or mailed.
 */
export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  const at = email.lastIndexOf('@')
  if (email.length > MAX_ADDRESS || at < 1 || at !== email.indexOf('@')) return null
  const local = email.slice(0, at), domain = email.slice(at + 1)
  return local.length <= 64 && LOCAL.test(local) && DOMAIN.test(domain) ? email : null
}

// Check against every listed key, sign with the first (docs/security-model.md, Keys).
const hashWith = (key: string, id: string, email: string, code: string) => createHmac('sha256', key).update(`${id}\n${email}\nsign-in\n${code}`).digest('hex')
const matches = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * The user for an address, made on first use. A race on the unique address is absorbed. Gives the user no access.
 */
export async function ensureUser(email: string): Promise<User> {
  const em = await entityManager()
  const found = await em.findOne(User, { email })
  if (found) return found
  try { em.create(User, { email }); await em.flush() } catch (error) { if (!changedByOther(error)) throw error }
  return (await (await entityManager()).findOneOrFail(User, { email }))
}

// Done while a sign-in request is handled, because there is no job for it. Rows the hourly counts still need are never touched.
async function cleanup() {
  try {
    const em = await entityManager()
    const now = Date.now()
    await em.nativeDelete(SignInChallenge, { createdAt: { $lt: new Date(now - KEEP_MS) } })
    await em.nativeDelete(Session, { $or: [{ expiresAt: { $lt: new Date(now) } }, { lastSeenAt: { $lt: new Date(now - 3 * HOUR_MS) } }] })
  } catch (error) { console.error('Clearing old sign-ins failed:', (error as { code?: string }).code ?? (error as Error).name) }
}

// The answer never depends on whether the address is known, or on whether a code was sent: the caller shows the same page.
// What can differ is time: a code that is sent waits for the mail server, one that is not does not. It is written down in docs/security-model.md.
export async function requestCode(raw_: unknown, browserToken: string | undefined, knownCookie?: string): Promise<{ ok: false } | { ok: true; browserToken: string }> {
  const email = normaliseEmail(raw_)
  if (!email) return { ok: false }
  // Checked whatever the address, and never answered differently: it only raises this address's hourly limit, in the same transaction as the count.
  const limit = PER_ADDRESS + (isKnown(keys().loginCodes[0]!.key, email, knownCookie, Date.now()) ? KNOWN_EXTRA : 0)
  const browser = isToken(browserToken) ? browserToken : randomBytes(32).toString('hex')
  await cleanup()
  const code = String(randomInt(0, 100_000_000)).padStart(8, '0')
  const id = randomUUID()
  const em = await entityManager()
  const user = await em.findOne(User, { email })
  const exempt = (await em.count(OfficeAssignment, { userId: user?.id ?? randomUUID(), activeMarker: 1 })) > 0 // the same query for an unknown address: equal work
  try { em.create(SignInGate, { slot: 1, turns: 0 }); await em.flush() } catch (error) { if (!changedByOther(error)) throw error } // made once
  const issued = await (await entityManager()).transactional(async (tx) => {
    // Takes the gate's row first: requests take turns, and each counts after the one before has committed.
    await tx.nativeUpdate(SignInGate, { slot: 1 }, { turns: raw('turns + 1') })
    const now = Date.now(), at = (ms: number) => new Date(now - ms)
    if (await tx.count(SignInChallenge, { email, createdAt: { $gte: at(GAP_MS) } })) return false
    if ((await tx.count(SignInChallenge, { email, createdAt: { $gte: at(HOUR_MS) } })) >= limit) return false
    if (!exempt && (await tx.count(SignInChallenge, { counted: true, createdAt: { $gte: at(HOUR_MS) } })) >= PER_INSTALLATION) return false
    const browserHash = sha256(browser)
    await tx.nativeUpdate(SignInChallenge, { browserHash, consumedAt: null }, { consumedAt: new Date(now) }) // this browser's earlier code is cancelled
    tx.create(SignInChallenge, { id, email, codeHash: hashWith(keys().loginCodes[0]!.key, id, email, code), browserHash, attemptsLeft: ATTEMPTS, counted: !exempt, expiresAt: new Date(now + CODE_MS), consumedAt: null, createdAt: new Date(now) })
    return true
  }).catch((error) => { if (changedByOther(error)) return false; throw error })
  if (issued) {
    await sendMail(email, 'Your Akrogon sign-in code', `Your sign-in code is ${code}\n\nIt works once, for 10 minutes, in the browser where you asked for it. If you did not ask for it, ignore this message: nobody can sign in without it.\n`, await brandForMail())
      .catch((error) => console.error('Sending the sign-in code failed:', (error as { code?: string }).code ?? (error as Error).name)) // no address, no code
  }
  return { ok: true, browserToken: browser }
}

// A code is looked for by this browser's cookie only. No cookie, or none that matches, touches no row and costs no attempt.
// Exactly one conditional update takes an attempt, and exactly one consumes the code, so parallel requests cannot get more than they are owed.
export async function verifyCode(browserToken: string | undefined, entered: unknown): Promise<{ token: string; expiresAt: Date; known: { value: string; maxAge: number } } | null> {
  if (!isToken(browserToken) || typeof entered !== 'string') return null
  await cleanup()
  const em = await entityManager()
  const now = new Date()
  const challenge = await em.findOne(SignInChallenge, { browserHash: sha256(browserToken), consumedAt: null, expiresAt: { $gt: now } }, { orderBy: { createdAt: 'desc' } })
  if (!challenge) return null
  try {
    const taken = await em.nativeUpdate(SignInChallenge, { id: challenge.id, attemptsLeft: { $gt: 0 }, consumedAt: null, expiresAt: { $gt: now } }, { attemptsLeft: raw('attempts_left - 1') })
    if (taken !== 1) return null
    const code = entered.replace(/\s/g, '')
    if (!/^[0-9]{8}$/.test(code) || !keys().loginCodes.some(({ key }) => matches(hashWith(key, challenge.id, challenge.email, code), challenge.codeHash))) return null
    if ((await em.nativeUpdate(SignInChallenge, { id: challenge.id, consumedAt: null }, { consumedAt: now })) !== 1) return null
    const session = await startSession((await ensureUser(challenge.email)).id)
    return { ...session, known: knownValue(keys().loginCodes[0]!.key, challenge.email, Date.now()) }
  } catch (error) {
    if (changedByOther(error)) return null
    throw error
  }
}
