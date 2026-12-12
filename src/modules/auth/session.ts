import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { entityManager } from '../../platform/db'
import { Presence, Session, User } from './entities'

// Provisional until the owner confirms decision 7 (docs/development-roadmap.md): 12 hours in total and 1 hour idle for everybody.
// The server decides both, from its own clock and the database, never from the cookie.
export const SESSION_COOKIE = '__Host-akrogon_session'
export const CHALLENGE_COOKIE = '__Host-akrogon_challenge' // the browser's half of a code: only its hash is stored
export const ABSOLUTE_MS = 12 * 3600_000
export const IDLE_MS = 3600_000
const TOUCH_MS = 60_000
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
export const isToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export type Person = { id: string; email: string; sessionId: string; signedInAt: Date }

// A new token at every sign-in. Only its hash is stored.
export async function startSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ABSOLUTE_MS)
  const em = await entityManager()
  em.create(Session, { userId, tokenHash: sha256(token), createdAt: now, lastSeenAt: now, expiresAt })
  await em.flush()
  return { token, expiresAt }
}

// `touch: false` reads the session without moving its idle time: for a poll the person does not know about (live notices), which must not keep a forgotten tab signed in.
export async function personFromToken(token: string | undefined, touch = true): Promise<Person | null> {
  if (!isToken(token)) return null
  const em = await entityManager()
  const session = await em.findOne(Session, { tokenHash: sha256(token) })
  const now = Date.now()
  if (!session || session.expiresAt.getTime() <= now || session.lastSeenAt.getTime() <= now - IDLE_MS) return null
  const user = await em.findOne(User, { id: session.userId })
  if (!user) return null
  // Moved at most once a minute, and only forward: a request that raced another leaves it as it is.
  if (touch && session.lastSeenAt.getTime() < now - TOUCH_MS) await em.nativeUpdate(Session, { id: session.id, lastSeenAt: { $lt: new Date(now - TOUCH_MS) } }, { lastSeenAt: new Date(now) })
  return { id: user.id, email: user.email, sessionId: session.id, signedInAt: session.createdAt }
}

export async function currentPerson(touch = true): Promise<Person | null> {
  return personFromToken((await cookies()).get(SESSION_COOKIE)?.value, touch)
}

export async function endSession(token: string | undefined) {
  if (!isToken(token)) return
  const em = await entityManager()
  const session = await em.findOne(Session, { tokenHash: sha256(token) }, { fields: ['userId'] })
  // Signing out drops the person from who is online at once. A copy that has not applied the presence migration has no table: that must not stop signing out.
  if (session) await em.nativeUpdate(Presence, { userId: session.userId }, { seenAt: null }).catch(() => 0)
  await em.nativeDelete(Session, { tokenHash: sha256(token) })
}

// The one rule for a sensitive action (docs/authentication-and-permissions.md, Sensitive actions): the person must have entered a code in the last
// 15 minutes. A service calls it itself, after its permission check, and a page turns the answer (needsSignInAgain) into "sign in again".
// Passing the person is for a caller that has them already; without one it looks the person up.
export const FRESH_MS = 15 * 60_000
export const SIGN_IN_AGAIN = 'SIGN_IN_AGAIN'
export const needsSignInAgain = (error: unknown) => (error as { code?: string } | null)?.code === SIGN_IN_AGAIN
export async function requireRecentCode(person?: Person | null): Promise<Person> {
  const who = person === undefined ? await currentPerson() : person
  if (!who) throw new Error('FORBIDDEN')
  // abs: after the host's clock is set back, a sign-in "in the future" must not count as recent for hours.
  if (Math.abs(Date.now() - who.signedInAt.getTime()) > FRESH_MS) throw Object.assign(new Error(SIGN_IN_AGAIN), { code: SIGN_IN_AGAIN })
  return who
}

// The guard of the person's own pages and actions (their sessions): a valid session and nothing more. It gives no access to the lodge's records.
export async function requirePerson(): Promise<Person> {
  const person = await currentPerson()
  if (!person) throw new Error('FORBIDDEN')
  return person
}
