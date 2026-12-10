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
import { brandForMail } from '../lodge/service'
import { openBodies } from '../offices/bodies'
import { Invitation } from '../offices/entities'
import { forbidden, heldHere, holdings, personActor, scheduleActor } from '../offices/guard'
import { BODIES, type Body } from '../offices/permissions'
import { Membership, Person } from './entities'
import { officer, refuse, uuid } from './shared'

// Linking a signed-in user to a person, body by body (docs/research/plan-members-and-files.md, section 6; owner's decision on #113, option C). The ONLY way people.user_id and
// memberships.linked_at are set: an officer with members.invite IN THAT BODY names the address on the record; a job makes a single-use link for that body's membership (32 random bytes,
// only the SHA-256 stored, 7 days; the invitation's subject is the membership) and mails it; the person signs in with exactly that address, within 15 minutes, and presses Accept.
// Accepting links that body only: people.user_id stays the person's one sign-in, and each membership has its own linked_at, which is what access (access.ts) requires. An address that
// merely matches a person's email gives nothing. Opening the page changes nothing. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ALREADY_LINKED, TOO_SOON (one a minute for a
// person in a body), LIMIT (five an hour), NOT_LINKED, SIGN_IN_AGAIN, CHANGED and, for every way a link is unusable, the one answer INVITATION. No officer links or unlinks
// themselves: another officer must. Audit entries name fields, never an address.
const DAYS = 7
export const GAP_MS = 60_000 // between two invitations to one person, as for sign-in codes
export const PER_HOUR = 5 // invitations to one person in an hour
// Statuses in good standing: the only ones that may be invited or linked.
const GOOD = ['active', 'honorary']
// Per body: a link for one membership never touches another body's.
const kill = (em: EntityManager, membershipId: string) => em.nativeUpdate(Invitation, { purpose: 'link_membership', subjectId: membershipId, usedAt: null, expiresAt: { $gt: new Date() } }, { expiresAt: new Date() })
const linkEntry = (action: string, body: Body, personId: string, fields: string): Entry => ({ action, recordType: 'person', recordId: personId, body, changes: { details: { from: null, to: fields } } })

/**
 * Queues an invitation to link a sign-in to this body's membership. Needs members.invite in the body and a sign-in from the last 15 minutes.
 * Refuses with ALREADY_LINKED, TOO_SOON, LIMIT or NOT_FOUND (not in good standing). Lock order: membership, then person. Enqueues the mail job in the same transaction.
 */
export async function inviteToLink(body: Body, personId: unknown, address: unknown): Promise<{ sent: true }> {
  const actor = await officer('members.invite', body)
  const me = await requireRecentCode()
  const id = uuid(personId), email = normaliseEmail(address)
  if (!email) throw refuse('BAD_INPUT')
  if (email === normaliseEmail(me.email)) throw forbidden() // nobody links themselves
  try {
    return await audited(actor, async (em) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership || membership.erasedAt) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.invite')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (person.userId === actor.id) throw forbidden()
      if (membership.linkedAt) throw refuse('ALREADY_LINKED')
      if (!GOOD.includes(membership.currentStatus)) throw refuse('NOT_FOUND') // only a member in good standing is invited
      // Already signed in through the other body: this body's link is for that same address, which another body's officer may not change.
      if (person.userId && person.email !== email) throw refuse('BAD_INPUT')
      // Counted from the history entries of the requests, written in this same transaction after the person's row is locked: kept in the database, so a restart forgets nothing.
      const sent = (ms: number) => em.count(AuditEntry, { action: 'member.link.invited', recordId: id, body, createdAt: { $gte: new Date(Date.now() - ms) } })
      if (await sent(GAP_MS)) throw refuse('TOO_SOON')
      if ((await sent(3600_000)) >= PER_HOUR) throw refuse('LIMIT')
      person.email = email
      await kill(em, membership.id) // an older link of this body is dead from this commit
      await enqueue(em, { kind: 'member.link.invite', key: `member.link.invite:${id}:${randomUUID()}`, payload: { personId: id, body, by: actor.id } })
      await em.flush()
      return { result: { sent: true as const }, entry: linkEntry('member.link.invited', body, id, 'email') }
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
        const membership = await em.findOne(Membership, { personId, body: body as Body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
        const person = membership ? await em.findOne(Person, { id: personId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) : null
        const ok = membership && !membership.erasedAt && !membership.linkedAt && GOOD.includes(membership.currentStatus) && person?.email && !person.anonymisedAt && !person.deletedAt
        if (!membership || !person?.email || !ok) throw refuse('SKIPPED') // the record changed since the request: nothing is made or sent
        await kill(em, membership.id) // the latest request wins
        em.create(Invitation, { tokenHash: sha256(token), email: person.email, purpose: 'link_membership', subjectId: membership.id, expiresAt: new Date(Date.now() + DAYS * 86_400_000), usedAt: null, createdBy: by })
        await em.flush()
        return { result: person.email, entry: linkEntry('member.link.created', body as Body, personId, 'link') }
      }).catch((error) => { if ((error as { code?: string }).code === 'SKIPPED') return null; throw error })
      if (!sending) return
      const lodge = (await bodyName(body as Body)) || 'your lodge'
      const link = `https://${config().hosts[0]}/link/${token}`
      // From here a throw, or a runner killed at any point, leaves the job `uncertain`: it is never sent again by itself.
      await sendMail(sending, `${lodge} invites you to sign in`.replace(/[\r\n]+/g, ' '),
        `${lodge} invites you to link your sign-in to your record, so that you can use the members' area.\n\nTo accept, open this link and sign in with this email address:\n${link}\n\nOpening the link changes nothing. The link works once and ends after ${DAYS} days.\nIf you did not expect this, ignore this email.\n`, await brandForMail(body as Body))
    },
  },
}

/**
 * Cuts this body's link. Needs members.invite in the body and a recent sign-in; an officer cannot unlink themselves. Refuses NOT_LINKED when there is no link.
 * The person's sign-in is released only when no other body is still linked.
 */
export async function unlink(body: Body, personId: unknown): Promise<{ unlinked: true }> {
  const actor = await officer('members.invite', body)
  await requireRecentCode()
  const id = uuid(personId)
  try {
    return await audited(actor, async (em) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership || membership.erasedAt) throw refuse('NOT_FOUND')
      const held = await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)
      if (!(await heldHere(em, held, body)).has('members.invite')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (!membership.linkedAt) throw refuse('NOT_LINKED')
      if (person.userId === actor.id) throw forbidden() // no officer unlinks themselves
      // Cuts this body only. The person's sign-in stays on the record while any other body still has its link, and goes with the last one.
      membership.linkedAt = null
      if (!(await em.count(Membership, { personId: id, body: { $ne: body }, linkedAt: { $ne: null } }))) person.userId = null
      await kill(em, membership.id)
      await em.flush()
      return { result: { unlinked: true as const }, entry: linkEntry('member.unlinked', body, id, 'sign-in link') }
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
  const membership = found?.subjectId ? await em.findOne(Membership, { id: found.subjectId, linkedAt: null, erasedAt: null, currentStatus: { $in: GOOD } }) : null
  const person = membership ? await em.findOne(Person, { id: membership.personId, anonymisedAt: null, deletedAt: null }) : null
  if (!found || !membership || !person || (person.userId && person.userId !== user.id) || person.email !== user.email || found.createdBy === user.id || !(await openBodies(em)).includes(membership.body as Body)) return { state: 'unusable' }
  return { state: 'usable', name: `${person.firstName} ${person.lastName}`, lodge: (await bodyName(membership.body as Body)) || 'your lodge' }
}

/**
 * The signed-in person accepts the link sent to their address. Every failure of the link is the one code INVITATION, so it says nothing about why.
 * Spends the token with a conditional update, links this body only, and ends the person's other sessions on the first link.
 */
export async function acceptLink(tokenValue: unknown): Promise<{ linked: true }> {
  const user = await requireRecentCode(await requirePerson())
  if (!isToken(tokenValue)) throw refuse('INVITATION')
  const hash = sha256(tokenValue)
  const first = await (await entityManager()).findOne(Invitation, { tokenHash: hash, purpose: 'link_membership' }, { fields: ['subjectId'] })
  if (!first?.subjectId) throw refuse('INVITATION')
  const membershipId = first.subjectId
  try {
    return await audited(personActor(user, null, null), async (em) => {
      // Lock order as in inviteToLink and unlink: the body's membership, then the person.
      const membership = await em.findOne(Membership, { id: membershipId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership || membership.erasedAt || membership.linkedAt || !GOOD.includes(membership.currentStatus)) throw refuse('INVITATION')
      const body = membership.body as Body, personId = membership.personId
      const person = await em.findOne(Person, { id: personId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || (person.userId && person.userId !== user.id) || person.anonymisedAt || person.deletedAt || !person.email || person.email !== user.email) throw refuse('INVITATION')
      const now = new Date()
      const found = await em.findOne(Invitation, { tokenHash: hash, purpose: 'link_membership', subjectId: membershipId, email: user.email, usedAt: null, expiresAt: { $gt: now } })
      // Nobody accepts a link they made themselves, and the officer who made it must still hold members.invite in THIS body, which must be open.
      if (!found || found.createdBy === user.id || !BODIES.includes(body) || !(await openBodies(em)).includes(body)) throw refuse('INVITATION')
      if (!(await heldHere(em, await holdings(em, found.createdBy), body)).has('members.invite')) throw refuse('INVITATION')
      if (!person.userId && (await em.count(Person, { userId: user.id }))) throw refuse('ALREADY_LINKED')
      // Of two at once, one wins: the link is spent by a conditional update that names the token, the address, "not used" and "not expired".
      if ((await em.nativeUpdate(Invitation, { tokenHash: hash, purpose: 'link_membership', subjectId: membershipId, email: user.email, usedAt: null, expiresAt: { $gt: now } }, { usedAt: now })) !== 1) throw refuse('INVITATION')
      const first = !person.userId
      person.userId = user.id
      membership.linkedAt = now
      await kill(em, membershipId)
      if (first) await em.nativeDelete(Session, { userId: user.id, id: { $ne: user.sessionId } }) // every other browser signs in again
      await em.flush()
      return { result: { linked: true as const }, entry: linkEntry('member.linked', body, personId, 'sign-in link') }
    })
  } catch (error) {
    if (changedByOther(error) || (error as { code?: string }).code === 'NOT_FOUND') throw refuse('INVITATION')
    throw error
  }
}
