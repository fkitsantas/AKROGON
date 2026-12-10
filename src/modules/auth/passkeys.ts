import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { LockMode, raw } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { hostIsKnown } from '../../platform/hosts'
import { audited } from '../audit/service'
import { personActor } from '../offices/guard'
import { Passkey, PasskeyChallenge, SignInGate, User } from './entities'
import { isToken, requirePerson, requireRecentCode, sha256, startSession } from './session'
import { MAX_CREDENTIAL_ID, bytes, counterGoesBack, hashOf, verifyAssertion, verifyRegistration, type Check } from './webauthn'

// Passkeys (docs/authentication-and-permissions.md, Passkeys). A passkey identifies a user, as an emailed code does, and gives no access: permissions come only from offices and membership.
// Services take the host and the browser's JSON, never cookies or headers, so that a phone app's API (#132) can call the same functions. Numbers marked provisional wait for the owner.
export const CHALLENGE_MS = 5 * 60_000
export const MAX_PASSKEYS = 10 // provisional: a person's passkeys
export const REGISTER_PER_HOUR = 10 // provisional: registrations a person may start in an hour
export const SIGN_IN_PER_BROWSER = 20 // provisional: sign-in attempts one browser (its own cookie) may start in an hour
export const SIGN_IN_PER_HOUR = 120 // provisional: sign-in attempts for the installation in an hour; the code is the way in if a stranger uses them up
const HOUR_MS = 3600_000
const KEEP_MS = 24 * HOUR_MS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const fail = (code: string): never => { throw Object.assign(new Error(code), { code }) }
const none = () => Object.assign(new Error('NONE'), { code: 'NONE' })
const unlessNone = (error: unknown) => { if ((error as { code?: string }).code !== 'NONE') throw error }

/**
 * A passkey as its owner sees it. The key itself is never returned.
 */
export type OwnPasskey = { id: string; name: string; createdAt: Date; lastUsedAt: Date | null }

// The relying party is the site's own address, one of the lodge's web addresses (the site and the members' area share it). An unknown host is refused.
// Only `https://<host>` is an origin today; a phone app's origin is added here later (#132).
function relying(host: unknown): { rpId: string; origins: string[] } {
  const hosts = config().hosts
  if (typeof host !== 'string' || !hostIsKnown(host, hosts)) return fail('HOST')
  const name = host.toLowerCase().replace(/\.(?=:\d+$|$)/, '')
  return { rpId: name.replace(/:\d+$/, ''), origins: [`https://${name}`] }
}

// Several people press at once and the limits stay exact: each request first takes a turn on the one gate row, as the emailed codes do.
async function issue(purpose: 'register' | 'sign-in', userId: string | null, perHour: number, browser: string | null = null): Promise<Buffer | null> {
  const em = await entityManager()
  try { em.create(SignInGate, { slot: 1, turns: 0 }); await em.flush() } catch (error) { if (!changedByOther(error)) throw error }
  const challenge = randomBytes(32)
  const ok = await (await entityManager()).transactional(async (tx) => {
    await tx.nativeUpdate(SignInGate, { slot: 1 }, { turns: raw('turns + 1') })
    const now = Date.now()
    await tx.nativeDelete(PasskeyChallenge, { createdAt: { $lt: new Date(now - KEEP_MS) } })
    if ((await tx.count(PasskeyChallenge, { purpose, ...(userId ? { userId } : {}), createdAt: { $gte: new Date(now - HOUR_MS) } })) >= perHour) return false
    const browserHash = browser ? sha256(browser) : null
    if (browserHash && (await tx.count(PasskeyChallenge, { browserHash, createdAt: { $gte: new Date(now - HOUR_MS) } })) >= SIGN_IN_PER_BROWSER) return false
    tx.create(PasskeyChallenge, { id: randomUUID(), purpose, userId, browserHash, challengeHash: hashOf(challenge), expiresAt: new Date(now + CHALLENGE_MS), consumedAt: null, createdAt: new Date(now) })
    return true
  }).catch((error) => { if (changedByOther(error)) return false; throw error })
  return ok ? challenge : null
}

// One conditional update takes the challenge, before anything else is checked: a wrong answer burns it, and two requests cannot both use it.
async function take(purpose: 'register' | 'sign-in', userId: string | null, clientDataJSON: Buffer): Promise<Buffer> {
  let challenge: unknown
  try { challenge = (JSON.parse(clientDataJSON.toString('utf8')) as { challenge?: unknown }).challenge } catch { return fail('INVALID') }
  const raw_ = bytes(challenge, 64)
  const taken = await (await entityManager()).nativeUpdate(PasskeyChallenge, { challengeHash: hashOf(raw_), purpose, userId, consumedAt: null, expiresAt: { $gt: new Date() } }, { consumedAt: new Date() })
  return taken === 1 ? raw_ : fail('INVALID')
}

/**
 * The person's own passkeys, oldest first. Needs a session.
 */
export async function listOwnPasskeys(): Promise<OwnPasskey[]> {
  const person = await requirePerson()
  const rows = await (await entityManager()).find(Passkey, { userId: person.id }, { orderBy: { createdAt: 'asc' }, limit: MAX_PASSKEYS })
  return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt, lastUsedAt: row.lastUsedAt ?? null }))
}

const cleanName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : ''
  return name.length >= 1 && name.length <= 60 && !/\p{C}/u.test(name) ? name : fail('INVALID')
}

// Adding needs a code entered in the last 15 minutes, as every change of how a person signs in does.
export async function beginAddPasskey(host: unknown): Promise<Record<string, unknown>> {
  const person = await requireRecentCode(await requirePerson())
  const { rpId } = relying(host)
  const challenge = await issue('register', person.id, REGISTER_PER_HOUR)
  if (!challenge) return fail('LIMIT')
  const existing = await (await entityManager()).find(Passkey, { userId: person.id }, { fields: ['credentialId'], limit: MAX_PASSKEYS })
  return {
    challenge: challenge.toString('base64url'), rp: { id: rpId, name: rpId },
    user: { id: Buffer.from(person.id).toString('base64url'), name: person.email, displayName: person.email },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    timeout: CHALLENGE_MS, attestation: 'none',
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    excludeCredentials: existing.map((p) => ({ type: 'public-key', id: p.credentialId })),
  }
}

/**
 * Finishes adding a passkey. Needs a recent code. The person row is locked so the limit of ten holds; audit entry auth.passkey.added in the same transaction.
 * Errors: INVALID, HOST, LIMIT, DUPLICATE.
 */
export async function finishAddPasskey(host: unknown, name: unknown, response: unknown): Promise<{ id: string }> {
  const person = await requireRecentCode(await requirePerson()) // a code, never a passkey sign-in
  const label = cleanName(name)
  const { rpId, origins } = relying(host)
  const r = (response ?? {}) as Record<string, unknown>
  const clientDataJSON = bytes(r.clientDataJSON), attestationObject = bytes(r.attestationObject)
  const check: Check = { expectedChallenge: await take('register', person.id, clientDataJSON), rpId, origins }
  const registered = verifyRegistration({ clientDataJSON, attestationObject }, check)
  const id = randomUUID()
  await audited(personActor(person, null, null), async (em) => {
    await em.findOne(User, { id: person.id }, { lockMode: LockMode.PESSIMISTIC_WRITE }) // two additions at once cannot pass the limit
    if ((await em.count(Passkey, { userId: person.id })) >= MAX_PASSKEYS) fail('LIMIT')
    if (await em.count(Passkey, { credentialId: registered.credentialId })) fail('DUPLICATE')
    em.create(Passkey, { id, userId: person.id, credentialId: registered.credentialId, publicKey: registered.publicKey, alg: registered.alg, signCount: registered.signCount, backupEligible: registered.backupEligible, name: label, createdAt: new Date(), lastUsedAt: null })
    return { result: null, entry: { action: 'auth.passkey.added', recordType: 'passkey', recordId: id, changes: { name: { from: null, to: label } } } }
  }).catch((error) => { if (changedByOther(error)) return fail('DUPLICATE'); throw error }) // the same credential id registered by two people at once
  return { id }
}

// Naming is not a change of how a person signs in, so it needs a session only. Only the person's own rows are touched; another's id changes nothing.
export async function renamePasskey(id: unknown, name: unknown): Promise<void> {
  const person = await requirePerson()
  const label = cleanName(name)
  if (typeof id !== 'string' || !UUID.test(id)) return
  await audited(personActor(person, null, null), async (em) => {
    const row = await em.findOne(Passkey, { id, userId: person.id }, { fields: ['id', 'name'] })
    if (!row || row.name === label || (await em.nativeUpdate(Passkey, { id, userId: person.id }, { name: label })) !== 1) throw none()
    return { result: null, entry: { action: 'auth.passkey.renamed', recordType: 'passkey', recordId: id, changes: { name: { from: row.name, to: label } } } }
  }).catch(unlessNone)
}

// Removing is a change of how a person signs in: the recent-code rule applies. The emailed code remains, so removing the last passkey locks nobody out.
export async function removePasskey(id: unknown): Promise<void> {
  const person = await requireRecentCode(await requirePerson())
  if (typeof id !== 'string' || !UUID.test(id)) return
  await audited(personActor(person, null, null), async (em) => {
    if ((await em.nativeDelete(Passkey, { id, userId: person.id })) !== 1) throw none()
    return { result: null, entry: { action: 'auth.passkey.removed', recordType: 'passkey', recordId: id } }
  }).catch(unlessNone)
}

// Sign-in asks for no address: the browser offers the passkeys it holds for this site, so nothing says whether an address is known.
// `browser` is the token of a cookie the caller keeps (the same kind of token as the code flow's): one browser cannot use up the installation's attempts alone. A caller without one gets a new token to keep.
// shortcut: a stranger who drops the cookie each time still counts against the installation's 120 an hour; the emailed code is then the way in.
export async function beginPasskeySignIn(host: unknown, browserToken?: string): Promise<{ options: Record<string, unknown>; browserToken: string }> {
  const { rpId } = relying(host)
  const browser = isToken(browserToken) ? browserToken : randomBytes(32).toString('hex')
  const challenge = await issue('sign-in', null, SIGN_IN_PER_HOUR, browser)
  if (!challenge) return fail('LIMIT')
  return { browserToken: browser, options: { challenge: challenge.toString('base64url'), rpId, timeout: CHALLENGE_MS, userVerification: 'required', allowCredentials: [] } }
}

// Every failure gives null: the caller shows one answer, and says the emailed code is still there.
export async function finishPasskeySignIn(host: unknown, response: unknown): Promise<{ token: string; expiresAt: Date } | null> {
  try {
    const { rpId, origins } = relying(host)
    const r = (response ?? {}) as Record<string, unknown>
    const clientDataJSON = bytes(r.clientDataJSON), credentialId = bytes(r.credentialId, 1024)
    if (credentialId.length < 1 || credentialId.length > MAX_CREDENTIAL_ID) return null
    const check: Check = { expectedChallenge: await take('sign-in', null, clientDataJSON), rpId, origins }
    const em = await entityManager()
    const passkey = await em.findOne(Passkey, { credentialId: credentialId.toString('base64url') })
    if (!passkey) return null
    const asserted = verifyAssertion({ credentialId, clientDataJSON, authenticatorData: bytes(r.authenticatorData), signature: bytes(r.signature), userHandle: r.userHandle ? bytes(r.userHandle, 128) : null }, passkey, check)
    if (asserted.userHandle !== passkey.userId) return null
    const user = await em.findOne(User, { id: passkey.userId })
    if (!user) return null
    if (counterGoesBack(passkey.signCount, asserted.signCount)) {
      // A counter that went back or stood still: the passkey may have been copied. Nobody is signed in, and the person can see it in the history. The passkey stays: their decision to remove it.
      await audited(personActor(user, null, null), async () => ({ result: null, entry: { action: 'auth.passkey.refused', recordType: 'passkey', recordId: passkey.id, result: 'refused' } }))
      return null
    }
    // Moved only forward and only from the value read: of two sign-ins with one count, one wins.
    if ((await em.nativeUpdate(Passkey, { id: passkey.id, signCount: passkey.signCount }, { signCount: asserted.signCount, lastUsedAt: new Date() })) !== 1) return null
    return await startSession(user.id, 'passkey') // not a code: it cannot add or remove a passkey, or do anything else that needs a recent code
  } catch (error) {
    if ((error as { code?: string }).code === 'INVALID' || (error as { code?: string }).code === 'HOST' || changedByOther(error)) return null
    throw error
  }
}
