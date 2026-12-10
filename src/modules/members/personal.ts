import 'server-only'
import { LockMode, type FilterQuery } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { audited, type Entry } from '../audit/service'
import { Passkey, Session, User } from '../auth/entities'
import { requirePerson, requireRecentCode } from '../auth/session'
import { rankName } from '../levels/ladder'
import { PersonLevel, PersonTitle } from '../levels/entities'
import { OfficeTransfer } from '../offices/entities'
import { openBodies, scopeOfOffice } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { recordErasure, withdrawIfNotErased } from '../../platform/revocations'
import { anonymisePerson, FORMER } from './anonymise'
import { Membership, MembershipStatus, Person } from './entities'
import { ENDS_ACCESS, officer, refuse, uuid } from './shared'

// A person's own data, and its erasure (docs/research/plan-members-and-files.md, section 10; docs/security-model.md, Privacy). Errors have a `code`: FORBIDDEN, NOT_FOUND, SIGN_IN_AGAIN,
// STILL_MEMBER (a membership that has not ended), HOLDS_OFFICE (the person's sign-in still holds an office: hand it over first), IN_HANDOVER (an open handover or Installation item names them: finish or cancel it first) and CHANGED. Nothing here logs, and no value goes into an audit entry.
// What is NOT erased, and why: the membership rows, their statuses and dates, the degrees (they hold no name once the names are gone, and attendance and clearance need them), the membership
// number, and every history entry (records belong to offices and actions keep the person who did them: the user id stays, the history is add-only and keeps the name it has). A backup made earlier still holds the data:
// the one backup kept on the server until it is replaced, and any copy somebody downloaded. Files are not part of a person's data, and nobody's opening of one is recorded.
export { FORMER }
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/**
 * Everything held about one person, as the file they download. Contains no key material and no other person's data.
 */
export type OwnData = {
  exportedAt: string
  person: { firstName: string; lastName: string; knownAs: string | null; email: string | null; phone: string | null; address: string | null }
  signIn: { email: string; since: string; appearOffline: boolean; sessions: { startedAt: string; lastUsedAt: string; lastAskedWhoIsOnlineAt: string | null }[]; passkeys: { name: string; addedAt: string; lastUsedAt: string | null }[] }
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
  const memberships = await em.find(Membership, { personId: person.id, erasedAt: null }, { orderBy: { body: 'asc' } })
  const statuses = await em.find(MembershipStatus, { membershipId: { $in: memberships.map((m) => m.id) } }, { orderBy: { startsOn: 'asc', createdAt: 'asc' } })
  const sessions = await em.find(Session, { userId: me.id }, { orderBy: { createdAt: 'asc' } })
  const passkeys = await em.find(Passkey, { userId: me.id }, { orderBy: { createdAt: 'asc' } }) // the names and times only, never the key
  const levels = await em.find(PersonLevel, { personId: person.id }, { orderBy: { createdAt: 'asc' } })
  const titles = await em.find(PersonTitle, { personId: person.id })
  return {
    exportedAt: new Date().toISOString(),
    person: { firstName: person.firstName, lastName: person.lastName, knownAs: person.knownAs ?? null, email: person.email ?? null, phone: person.phone ?? null, address: person.address ?? null },
    signIn: { email: user.email, since: user.createdAt.toISOString(), appearOffline: user.appearOffline, sessions: sessions.map((s) => ({ startedAt: s.createdAt.toISOString(), lastUsedAt: s.lastSeenAt.toISOString(), lastAskedWhoIsOnlineAt: iso(s.contactAt) })), passkeys: passkeys.map((k) => ({ name: k.name, addedAt: k.createdAt.toISOString(), lastUsedAt: iso(k.lastUsedAt) })) },
    memberships: memberships.map((m) => ({ body: m.body as Body, number: m.membershipNumber ?? null, status: m.currentStatus, linked: !!m.linkedAt, history: statuses.filter((s) => s.membershipId === m.id).map((s) => ({ status: s.status, startsOn: s.startsOn, endsOn: s.endsOn ?? null, reasonCode: s.reasonCode ?? null })) })),
    degrees: levels.map((l) => ({ body: l.body as Body, degree: rankName(l.body as Body, l.degreeRank), onDate: l.onDate ?? null, source: l.source, withdrawn: !!l.voidedAt })),
    titles: titles.map((t) => ({ body: t.body as Body, title: t.override })),
  }
}

// Erase a former member's personal data in ONE body (#134: the lodge and the chapter are separate bodies, and a member of both acts in each on their own). One transaction, in this order: the person's
// memberships are locked (the lodge's first, as everywhere), the permission is read again for THIS body, the person is locked, and then it is refused unless this body's membership has ended and, if no
// other body still has the person, the sign-in holds no office (an office of this body blocks it anyway). Then (anonymise.ts): this body's membership is marked erased and unlinked, and the names copied into this
// body's files, degrees and statuses become FORMER; the name, email, known-as name, the sign-in's address, sessions, invitations, codes, notices and "appear offline" go only when no other body still has the person.
// The history is never rewritten. One entry, with the person's id and no value. No officer erases themselves. Needs a sign-in from the last 15 minutes.
export async function eraseMember(body: Body, personId: unknown): Promise<{ erased: true }> {
  const actor = await officer('members.delete', body)
  await requireRecentCode()
  const id = uuid(personId)
  let line: string | undefined
  try {
    return await audited(actor, async (em) => {
      // The lodge's membership is locked first, then the chapter's, as changeStatus does.
      const memberships: Membership[] = []
      for (const b of ['lodge', 'chapter'] as const) { const m = await em.findOne(Membership, { personId: id, body: b }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }); if (m) memberships.push(m) }
      const here = memberships.find((m) => m.body === body)
      if (!here || here.erasedAt) throw refuse('NOT_FOUND')
      const held = await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, held, body)).has('members.delete')) throw forbidden()
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (person.userId && person.userId === actor.id) throw forbidden()
      if (!ENDS_ACCESS.includes(here.currentStatus)) throw refuse('STILL_MEMBER')
      const last = !memberships.some((m) => m.body !== body && !m.erasedAt)
      const userId = person.userId ?? null
      if (userId) { const seats = await holdings(em, userId); if (last ? seats.length : seats.some((h) => h.body === body)) throw refuse('HOLDS_OFFICE') }
      const user = userId && last ? await em.findOne(User, { id: userId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) : null
      const emails = [person.email, user?.email].filter((e): e is string => !!e)
      // A handover or an Installation item that is still open and names this person (by sign-in or by address) would seat them, or keep their address, after the erasure: refused, never cancelled here.
      const named: FilterQuery<OfficeTransfer>[] = [...(userId ? [{ incomingUserId: userId }] : []), ...(emails.length ? [{ incomingEmail: { $in: emails.map((e) => e.toLowerCase()) } }] : [])]
      // Only a handover of this body's offices stops an erasure that leaves the person with the other body (an erasure of the last body is stopped by any).
      if (named.length) for (const t of await em.find(OfficeTransfer, { openMarker: { $ne: null }, $or: named }, { fields: ['officeId'] })) if (last || (await scopeOfOffice(t.officeId, em)) === body) throw refuse('IN_HANDOVER')
      await anonymisePerson(em, person, body)
      line = recordErasure(id, body) // the last step before the commit (see src/platform/revocations.ts)
      const entry: Entry = { action: 'member.erased', recordType: 'person', recordId: id, body, changes: { details: { from: null, to: 'personal data' } } }
      return { result: { erased: true as const }, entry }
    })
  } catch (error) {
    // An error at or after COMMIT is ambiguous: the line is withdrawn only if this body's membership is not erased (looked at in a new transaction). If that cannot be told, the line stays.
    if (line) await withdrawIfNotErased(line, async () => !!(await (await entityManager()).findOne(Membership, { personId: id, body }, { refresh: true }))?.erasedAt)
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
