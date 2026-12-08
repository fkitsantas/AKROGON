import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { entityManager } from '../../platform/db'
import { Session, User } from './entities'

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

export async function personFromToken(token: string | undefined): Promise<Person | null> {
  if (!isToken(token)) return null
  const em = await entityManager()
  const session = await em.findOne(Session, { tokenHash: sha256(token) })
  const now = Date.now()
  if (!session || session.expiresAt.getTime() <= now || session.lastSeenAt.getTime() <= now - IDLE_MS) return null
  const user = await em.findOne(User, { id: session.userId })
  if (!user) return null
  // Moved at most once a minute, and only forward: a request that raced another leaves it as it is.
  if (session.lastSeenAt.getTime() < now - TOUCH_MS) await em.nativeUpdate(Session, { id: session.id, lastSeenAt: { $lt: new Date(now - TOUCH_MS) } }, { lastSeenAt: new Date(now) })
  return { id: user.id, email: user.email, sessionId: session.id, signedInAt: session.createdAt }
}

export async function currentPerson(): Promise<Person | null> {
  return personFromToken((await cookies()).get(SESSION_COOKIE)?.value)
}

export async function endSession(token: string | undefined) {
  if (!isToken(token)) return
  await (await entityManager()).nativeDelete(Session, { tokenHash: sha256(token) })
}
