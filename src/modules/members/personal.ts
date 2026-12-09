import 'server-only'
import { LockMode, type FilterQuery } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { AuditEntry } from '../audit/entities'
import { audited, type Entry } from '../audit/service'
import { Session, SignInChallenge, User } from '../auth/entities'
import { requirePerson, requireRecentCode } from '../auth/session'
import { rankName } from '../levels/ladder'
import { PersonLevel, PersonTitle } from '../levels/entities'
import { renameAdder } from '../files/service'
import { Invitation, Notice, OfficeTransfer } from '../offices/entities'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Membership, MembershipStatus, Person } from './entities'
import { ENDS_ACCESS, officer, refuse, uuid } from './shared'

// A person's own data, and its erasure (docs/research/plan-members-and-files.md, section 10; docs/security-model.md, Privacy). Errors have a `code`: FORBIDDEN, NOT_FOUND, SIGN_IN_AGAIN,
// STILL_MEMBER (a membership that has not ended), HOLDS_OFFICE (the person's sign-in still holds an office: hand it over first), IN_HANDOVER (an open handover or Installation item names them: finish or cancel it first) and CHANGED. Nothing here logs, and no value goes into an audit entry.
// What is NOT erased, and why: the membership rows, their statuses and dates, the degrees (they hold no name once the names are gone, and attendance and clearance need them), the membership
// number, and every history entry (records belong to offices and actions keep the person who did them: the user id stays, the name copy becomes FORMER). A backup made earlier still holds the data:
// the one backup kept on the server until it is replaced, and any copy somebody downloaded. Files are not part of a person's data, and nobody's opening of one is recorded.
export const FORMER = 'Former member'
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export type OwnData = {
  exportedAt: string
  person: { firstName: string; lastName: string; knownAs: string | null; email: string | null }
  signIn: { email: string; since: string; appearOffline: boolean; sessions: { startedAt: string; lastUsedAt: string; lastAskedWhoIsOnlineAt: string | null }[] }
  memberships: { body: Body; number: string | null; status: string; linked: boolean; history: { status: string; startsOn: string; endsOn: string | null; reasonCode: string | null }[] }[]
  degrees: { body: Body; degree: string; onDate: string | null; source: string; withdrawn: boolean }[]
  titles: { body: Body; title: string }[]
}

// The signed-in person's own record and sign-in data, in one object for them to keep: nobody else's, whatever is asked (no id is taken). Needs a sign-in from the last 15 minutes, because a stolen
// cookie must not be enough to carry the record away. A person with no linked record gets NOT_FOUND. It reads only, so no entry is written.
export async function exportOwnData(): Promise<OwnData> {
  const me = await requireRecentCode(await requirePerson())
  const em = await entityManager()
  const person = await em.findOne(Person, { userId: me.id, anonymisedAt: null, deletedAt: null })
  const user = person ? await em.findOne(User, { id: me.id }) : null
  if (!person || !user) throw refuse('NOT_FOUND')
  const memberships = await em.find(Membership, { personId: person.id }, { orderBy: { body: 'asc' } })
  const statuses = await em.find(MembershipStatus, { membershipId: { $in: memberships.map((m) => m.id) } }, { orderBy: { startsOn: 'asc', createdAt: 'asc' } })
  const sessions = await em.find(Session, { userId: me.id }, { orderBy: { createdAt: 'asc' } })
  const levels = await em.find(PersonLevel, { personId: person.id }, { orderBy: { createdAt: 'asc' } })
  const titles = await em.find(PersonTitle, { personId: person.id })
  return {
    exportedAt: new Date().toISOString(),
    person: { firstName: person.firstName, lastName: person.lastName, knownAs: person.knownAs ?? null, email: person.email ?? null },
    signIn: { email: user.email, since: user.createdAt.toISOString(), appearOffline: user.appearOffline, sessions: sessions.map((s) => ({ startedAt: s.createdAt.toISOString(), lastUsedAt: s.lastSeenAt.toISOString(), lastAskedWhoIsOnlineAt: iso(s.contactAt) })) },
    memberships: memberships.map((m) => ({ body: m.body as Body, number: m.membershipNumber ?? null, status: m.currentStatus, linked: !!m.linkedAt, history: statuses.filter((s) => s.membershipId === m.id).map((s) => ({ status: s.status, startsOn: s.startsOn, endsOn: s.endsOn ?? null, reasonCode: s.reasonCode ?? null })) })),
    degrees: levels.map((l) => ({ body: l.body as Body, degree: rankName(l.body as Body, l.degreeRank), onDate: l.onDate ?? null, source: l.source, withdrawn: !!l.voidedAt })),
    titles: titles.map((t) => ({ body: t.body as Body, title: t.override })),
  }
}

// Erase a former member's personal data. One transaction, in this order: the person's memberships are locked (the lodge's first, as everywhere), the permission is read again for every open body the
// person belongs to, the person is locked, and then it is refused unless every membership has ended and the sign-in holds no office. Then: the name becomes FORMER and the row's number, the email,
// the known-as name and the link to the sign-in go; the sign-in's address is replaced (the row stays, for the ids the history keeps), its sessions (and so what "who is online" kept), invitations, codes
// and notices go, and "appear offline" is reset; the name copied into the history (files, degrees, statuses, history entries) becomes FORMER. One entry, with the person's id and no value.
// No officer erases themselves. Needs a sign-in from the last 15 minutes.
export async function eraseMember(body: Body, personId: unknown): Promise<{ erased: true }> {
  const actor = await officer('members.delete', body)
  await requireRecentCode()
  const id = uuid(personId)
  try {
    return await audited(actor, async (em) => {
      // The lodge's membership is locked first, then the chapter's, as changeStatus does.
      const memberships: Membership[] = []
      for (const b of ['lodge', 'chapter'] as const) { const m = await em.findOne(Membership, { personId: id, body: b }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }); if (m) memberships.push(m) }
      if (!memberships.some((m) => m.body === body)) throw refuse('NOT_FOUND')
      const held = await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)
      const open = await openBodies(em)
      if (!open.includes(body)) throw refuse('NOT_FOUND')
      for (const m of memberships) if (open.includes(m.body as Body) && !(await heldHere(em, held, m.body as Body)).has('members.delete')) throw forbidden()
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (person.userId && person.userId === actor.id) throw forbidden()
      if (memberships.some((m) => !ENDS_ACCESS.includes(m.currentStatus))) throw refuse('STILL_MEMBER')
      const userId = person.userId ?? null
      if (userId && (await holdings(em, userId)).length) throw refuse('HOLDS_OFFICE')
      const user = userId ? await em.findOne(User, { id: userId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) : null
      const emails = [person.email, user?.email].filter((e): e is string => !!e)
      // A handover or an Installation item that is still open and names this person (by sign-in or by address) would seat them, or keep their address, after the erasure: refused, never cancelled here.
      const named: FilterQuery<OfficeTransfer>[] = [...(userId ? [{ incomingUserId: userId }] : []), ...(emails.length ? [{ incomingEmail: { $in: emails.map((e) => e.toLowerCase()) } }] : [])]
      if (named.length && (await em.count(OfficeTransfer, { openMarker: { $ne: null }, $or: named }))) throw refuse('IN_HANDOVER')
      person.firstName = FORMER
      person.lastName = `#${id.slice(0, 8)}`
      person.knownAs = null
      person.email = null
      person.userId = null
      person.anonymisedAt = new Date()
      await em.nativeUpdate(Membership, { personId: id }, { linkedAt: null })
      if (emails.length) {
        await em.nativeDelete(Invitation, { email: { $in: emails } })
        await em.nativeDelete(SignInChallenge, { email: { $in: emails } })
      }
      if (userId) {
        if (user) { user.email = `erased-${userId}@erased.invalid`; user.appearOffline = false }
        await em.nativeDelete(Session, { userId })
        await em.nativeDelete(Notice, { userId })
        await renameAdder(em, userId, FORMER)
        await em.nativeUpdate(PersonLevel, { setByUserId: userId }, { setByName: FORMER })
        await em.nativeUpdate(MembershipStatus, { setByUserId: userId }, { setByName: FORMER })
        await em.nativeUpdate(AuditEntry, { actorId: userId }, { actorName: FORMER })
      }
      await em.flush()
      const entry: Entry = { action: 'member.erased', recordType: 'person', recordId: id, body, changes: { details: { from: null, to: 'personal data' } } }
      return { result: { erased: true as const }, entry }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
