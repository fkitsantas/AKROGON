import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { AuditEntry } from '../audit/entities'
import { Passkey, PasskeyChallenge, Presence, Session, SignInChallenge, User } from '../auth/entities'
import { renameAdder } from '../files/service'
import { cutReplyLinks } from '../meetings/links'
import { PersonLevel } from '../levels/entities'
import { renameAuthors } from '../minutes/authors'
import { Invitation, Notice } from '../offices/entities'
import type { Body } from '../offices/permissions'
import { Membership, MembershipStatus, Person } from './entities'
import { FORMER, formerLast } from './names'

// What erasing a person in one body does to the data, with no permission check: the caller has made every one (eraseMember in personal.ts, and the step that applies the erasures again after a
// restore, src/platform/db/erasures.ts). The caller holds the person's row (and the memberships') locked in this transaction. See personal.ts for what is erased and what stays.
export { FORMER }

// Every sign-in this person had, not only the one linked now: a person who was unlinked before the erasure has no user_id on the record, but their linking is in the history
// (member.linked is written by the person themselves, so its actor is the sign-in). A sign-in that another record uses now is left out. shortcut: a link made after the backup that a
// restore brought back is not in that history, so a person unlinked in that gap keeps their name copies; the guide says so.
async function signIns(em: EntityManager, person: Person): Promise<string[]> {
  const linked = await em.find(AuditEntry, { action: 'member.linked', recordType: 'person', recordId: person.id }, { fields: ['actorId'] })
  const ids = [...new Set([person.userId, ...linked.map((e) => e.actorId)].filter((id): id is string => !!id))]
  const usedByOthers = new Set((await em.find(Person, { userId: { $in: ids }, id: { $ne: person.id } }, { fields: ['userId'] })).map((p) => p.userId))
  return ids.filter((id) => !usedByOthers.has(id))
}

// Erases the person's data in ONE body (#134, owner's decision of 10 December 2026: the lodge and the chapter are separate bodies and a member of both acts in each on their own). That body's
// membership is marked erased and unlinked, and the names this person's sign-ins left in THAT body's files, minutes, degrees and statuses become FORMER. The shared person record, the sign-in, its sessions
// and presence are anonymised only when no other body still holds a membership of them; otherwise they stay for the other body. The history (audit_entries.actor_name) is never rewritten.
/**
 * Erases one body's hold on a person and, if it is the last body, the shared record and sign-in (rules above).
 * No permission check: the caller has done them. Writes no audit entry; the caller's entry is in the same transaction.
 */
export async function anonymisePerson(em: EntityManager, person: Person, body: Body): Promise<void> {
  const id = person.id
  const membership = await em.findOneOrFail(Membership, { personId: id, body })
  const names = await signIns(em, person)
  membership.erasedAt ??= new Date()
  membership.linkedAt = null
  await cutReplyLinks(em, id, body, true) // this body's meetings: no reply link, no guest names
  const last = !(await em.count(Membership, { personId: id, body: { $ne: body }, erasedAt: null }))
  if (names.length) {
    // While another body still has the person, only this body's copies go. The last erasure renames every copy, whichever body it was written in (they may have acted as an officer in a body they were never a member of).
    await renameAdder(em, last ? null : body, names, FORMER)
    await renameAuthors(em, last ? null : body, names, FORMER)
    await em.nativeUpdate(PersonLevel, { ...(last ? {} : { body }), setByUserId: { $in: names } }, { setByName: FORMER })
    const here = last ? null : (await em.find(Membership, { body }, { fields: ['id'] })).map((m) => m.id)
    await em.nativeUpdate(MembershipStatus, { ...(here ? { membershipId: { $in: here } } : {}), setByUserId: { $in: names } }, { setByName: FORMER })
  }
  if (!last) { await em.flush(); return }
  await cutReplyLinks(em, id, null, true) // the last erasure: every body's meetings (a person may have a link from a body they have left)
  const userId = person.userId ?? null
  const user = userId ? await em.findOne(User, { id: userId }, { refresh: true }) : null
  const emails = [person.email, user?.email].filter((e): e is string => !!e)
  person.firstName = FORMER
  person.lastName = formerLast(id)
  person.knownAs = null
  person.email = null
  person.phone = null
  person.address = null
  person.userId = null
  person.anonymisedAt ??= new Date()
  if (emails.length) {
    await em.nativeDelete(Invitation, { email: { $in: emails } })
    await em.nativeDelete(SignInChallenge, { email: { $in: emails } })
  }
  if (userId) {
    if (user) { user.email = `erased-${userId}@erased.invalid` }
    await em.nativeDelete(Presence, { userId }) // the choice to appear offline and the last contact go with the person
    await em.nativeDelete(Session, { userId })
    await em.nativeDelete(Passkey, { userId }) // a passkey signs the person in: it goes with the sign-in
    await em.nativeDelete(PasskeyChallenge, { userId })
    await em.nativeDelete(Notice, { userId })
  }
  await em.flush()
}
