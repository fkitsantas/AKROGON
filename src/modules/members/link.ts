import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { config } from '../../platform/config'
import { changedByOther, entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import type { Handlers } from '../../platform/jobs'
import { sendMail } from '../../platform/mail'
import { AuditEntry } from '../audit/entities'
import { audited, type Entry } from '../audit/service'
import { Session } from '../auth/entities'
import { normaliseEmail } from '../auth/service'
import { isToken, requirePerson, requireRecentCode, sha256 } from '../auth/session'
import { bodyName } from '../lodge/identity'
import { lodgeNameForMail } from '../lodge/service'
import { openBodies } from '../offices/bodies'
import { Invitation } from '../offices/entities'
import { forbidden, heldHere, holdings, personActor, scheduleActor } from '../offices/guard'
import { BODIES, type Body } from '../offices/permissions'
import { Membership, Person } from './entities'
import { officer, refuse, uuid } from './shared'

// Linking a signed-in user to a person (docs/research/plan-members-and-files.md, section 6). The ONLY way people.user_id is set: an officer with members.invite names the
// address on the record; a job makes a single-use link (32 random bytes, only the SHA-256 stored, 7 days) and mails it; the person signs in with exactly that address, within
// 15 minutes, and presses Accept. An address that merely matches a person's email gives nothing. Opening the page changes nothing. Errors have a `code`: FORBIDDEN, NOT_FOUND,
// BAD_INPUT, ALREADY_LINKED, TOO_SOON (one a minute for a person), LIMIT (five an hour), NOT_LINKED, ALSO_ELSEWHERE (the person is a member of another body whose officers must unlink), SIGN_IN_AGAIN, CHANGED and, for every way a link is
// unusable, the one answer INVITATION. No officer links or unlinks themselves: another officer must. Audit entries name fields, never an address.
const DAYS = 7
export const GAP_MS = 60_000 // between two invitations to one person, as for sign-in codes
export const PER_HOUR = 5 // invitations to one person in an hour
const GOOD = ['active', 'honorary']
const bodiesOfMemberships = async (em: EntityManager, personId: string, good = false) =>
  (await em.find(Membership, { personId, ...(good ? { currentStatus: { $in: GOOD } } : {}) })).map((m) => m.body as Body).filter((b) => BODIES.includes(b))
// The link is one for the person, so whoever makes or uses it must hold members.invite in EVERY open body the person belongs to (a closed body gives no right and counts for nothing), and the person must be in good standing in at least one of them.
async function everywhere(em: EntityManager, userId: string, personId: string, lock?: LockMode.PESSIMISTIC_READ): Promise<boolean> {
  const held = await holdings(em, userId, lock), open = await openBodies(em)
  const mine = (await bodiesOfMemberships(em, personId)).filter((x) => open.includes(x))
  // Nothing to check is not a pass: a person with no membership in good standing in an open body cannot be linked.
  if (!(await bodiesOfMemberships(em, personId, true)).some((x) => open.includes(x))) return false
  for (const b of mine) if (!(await heldHere(em, held, b)).has('members.invite')) return false
  return true
}
const kill = (em: EntityManager, personId: string) => em.nativeUpdate(Invitation, { purpose: 'link_membership', subjectId: personId, usedAt: null, expiresAt: { $gt: new Date() } }, { expiresAt: new Date() })
const linkEntry = (action: string, bodies: Body[], personId: string, fields: string): Entry[] => bodies.map((body) => ({ action, recordType: 'person', recordId: personId, body, changes: { details: { from: null, to: fields } } }))

export async function inviteToLink(body: Body, personId: unknown, address: unknown): Promise<{ sent: true }> {
  const actor = await officer('members.invite', body)
  const me = await requireRecentCode()
  const id = uuid(personId), email = normaliseEmail(address)
  if (!email) throw refuse('BAD_INPUT')
  if (email === normaliseEmail(me.email)) throw forbidden() // nobody links themselves
  try {
    return await audited(actor, async (em) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.invite')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (person.userId) { if (person.userId === actor.id) throw forbidden(); throw refuse('ALREADY_LINKED') }
      if (!GOOD.includes(membership.currentStatus)) throw refuse('NOT_FOUND') // only a member in good standing is invited
      if (!(await everywhere(em, actor.id, id, LockMode.PESSIMISTIC_READ))) throw refuse('ALSO_ELSEWHERE')
      // Counted from the history entries of the requests, written in this same transaction after the person's row is locked: kept in the database, so a restart forgets nothing.
      const sent = (ms: number) => em.count(AuditEntry, { action: 'member.link.invited', recordId: id, createdAt: { $gte: new Date(Date.now() - ms) } })
      if (await sent(GAP_MS)) throw refuse('TOO_SOON')
      if ((await sent(3600_000)) >= PER_HOUR) throw refuse('LIMIT')
      person.email = email
      await kill(em, id) // an older link is dead from this commit
      await enqueue(em, { kind: 'member.link.invite', key: `member.link.invite:${id}:${randomUUID()}`, payload: { personId: id, body, by: actor.id } })
      await em.flush()
      return { result: { sent: true as const }, entry: linkEntry('member.link.invited', [body], id, 'email')[0]! }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}

// The job: makes the link and mails it. Not repeatable: a send that died stays `uncertain` until an officer invites again. The token lives only in this function and the mail.
export const linkHandlers: Handlers = {
  'member.link.invite': {
    repeatable: false,
    run: async ({ payload }) => {
      const personId = typeof payload.personId === 'string' ? payload.personId : '', by = typeof payload.by === 'string' ? payload.by : '', body = payload.body
      if (!/^[0-9a-f-]{36}$/.test(personId) || !/^[0-9a-f-]{36}$/.test(by) || !BODIES.includes(body as Body)) return
      const token = randomBytes(32).toString('hex')
      const sending = await audited(scheduleActor, async (em) => {
        const person = await em.findOne(Person, { id: personId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
        const ok = person?.email && !person.userId && !person.anonymisedAt && !person.deletedAt && (await em.count(Membership, { personId, body: body as Body, currentStatus: { $in: GOOD } }))
        if (!person?.email || !ok) throw refuse('SKIPPED') // the record changed since the request: nothing is made or sent
        await kill(em, personId) // the latest request wins
        em.create(Invitation, { tokenHash: sha256(token), email: person.email, purpose: 'link_membership', subjectId: personId, expiresAt: new Date(Date.now() + DAYS * 86_400_000), usedAt: null, createdBy: by })
        await em.flush()
        return { result: person.email, entry: linkEntry('member.link.created', [body as Body], personId, 'link') }
      }).catch((error) => { if ((error as { code?: string }).code === 'SKIPPED') return null; throw error })
      if (!sending) return
      const lodge = (await bodyName(body as Body)) || 'your lodge'
      const link = `https://${config().hosts[0]}/link/${token}`
      // From here a throw, or a runner killed at any point, leaves the job `uncertain`: it is never sent again by itself.
      await sendMail(sending, `${lodge} invites you to sign in`.replace(/[\r\n]+/g, ' '),
        `${lodge} invites you to link your sign-in to your record, so that you can use the members' area.\n\nTo accept, open this link and sign in with this email address:\n${link}\n\nOpening the link changes nothing. The link works once and ends after ${DAYS} days.\nIf you did not expect this, ignore this email.\n`, await lodgeNameForMail())
    },
  },
}

export async function unlink(body: Body, personId: unknown): Promise<{ unlinked: true }> {
  const actor = await officer('members.invite', body)
  await requireRecentCode()
  const id = uuid(personId)
  try {
    return await audited(actor, async (em) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership) throw refuse('NOT_FOUND')
      const held = await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)
      if (!(await heldHere(em, held, body)).has('members.invite')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (!person.userId) throw refuse('NOT_LINKED')
      if (person.userId === actor.id) throw forbidden() // no officer unlinks themselves
      // The link is one for the person, so unlinking cuts the other body too: only an officer who may do that there as well.
      const all = await bodiesOfMemberships(em, id)
      for (const other of all.filter((b) => b !== body)) if (!(await heldHere(em, held, other)).has('members.invite')) throw refuse('ALSO_ELSEWHERE')
      person.userId = null
      await kill(em, id)
      await em.flush()
      return { result: { unlinked: true as const }, entry: linkEntry('member.unlinked', all, id, 'sign-in link') }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}

// What the page of the link may say: only to the signed-in person the link was sent to, and the name on the record before they accept. Reads only.
export type LinkView = { state: 'unusable' } | { state: 'usable'; name: string; lodge: string }
export async function linkFor(tokenValue: unknown): Promise<LinkView> {
  const user = await requirePerson()
  if (!isToken(tokenValue)) return { state: 'unusable' }
  const em = await entityManager()
  const found = await em.findOne(Invitation, { tokenHash: sha256(tokenValue), purpose: 'link_membership', email: user.email, usedAt: null, expiresAt: { $gt: new Date() } })
  const person = found?.subjectId ? await em.findOne(Person, { id: found.subjectId, userId: null, anonymisedAt: null, deletedAt: null }) : null
  if (!found || !person || person.email !== user.email || found.createdBy === user.id) return { state: 'unusable' }
  const body = (await bodiesOfMemberships(em, person.id, true))[0]
  return body ? { state: 'usable', name: `${person.firstName} ${person.lastName}`, lodge: (await bodyName(body)) || 'your lodge' } : { state: 'unusable' }
}

export async function acceptLink(tokenValue: unknown): Promise<{ linked: true }> {
  const user = await requireRecentCode(await requirePerson())
  if (!isToken(tokenValue)) throw refuse('INVITATION')
  const hash = sha256(tokenValue)
  const first = await (await entityManager()).findOne(Invitation, { tokenHash: hash, purpose: 'link_membership' }, { fields: ['subjectId'] })
  if (!first?.subjectId) throw refuse('INVITATION')
  const personId = first.subjectId
  try {
    return await audited(personActor(user, null, null), async (em) => {
      const person = await em.findOne(Person, { id: personId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.userId || person.anonymisedAt || person.deletedAt || !person.email || person.email !== user.email) throw refuse('INVITATION')
      const now = new Date()
      const found = await em.findOne(Invitation, { tokenHash: hash, purpose: 'link_membership', subjectId: personId, email: user.email, usedAt: null, expiresAt: { $gt: now } })
      // Nobody accepts a link they made themselves, and the officer who made it must still hold members.invite in every body the person belongs to, and the person must be in good standing somewhere.
      if (!found || found.createdBy === user.id) throw refuse('INVITATION')
      if (!(await bodiesOfMemberships(em, personId, true)).length || !(await everywhere(em, found.createdBy, personId))) throw refuse('INVITATION')
      if (await em.count(Person, { userId: user.id })) throw refuse('ALREADY_LINKED')
      // Of two at once, one wins: the link is spent by a conditional update that names the token, the address, "not used" and "not expired".
      if ((await em.nativeUpdate(Invitation, { tokenHash: hash, purpose: 'link_membership', subjectId: personId, email: user.email, usedAt: null, expiresAt: { $gt: now } }, { usedAt: now })) !== 1) throw refuse('INVITATION')
      person.userId = user.id
      await kill(em, personId)
      await em.nativeDelete(Session, { userId: user.id, id: { $ne: user.sessionId } }) // every other browser signs in again
      await em.flush()
      return { result: { linked: true as const }, entry: linkEntry('member.linked', await bodiesOfMemberships(em, personId), personId, 'sign-in link') }
    })
  } catch (error) {
    if (changedByOther(error) || (error as { code?: string }).code === 'NOT_FOUND') throw refuse('INVITATION')
    throw error
  }
}
