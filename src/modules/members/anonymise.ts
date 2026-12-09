import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { AuditEntry } from '../audit/entities'
import { Session, SignInChallenge, User } from '../auth/entities'
import { renameAdder } from '../files/service'
import { PersonLevel } from '../levels/entities'
import { Invitation, Notice } from '../offices/entities'
import { Membership, MembershipStatus, Person } from './entities'

// What erasing a person does to the data, with no permission check: the caller has made every one (eraseMember in personal.ts, and the step that applies the erasures again after a
// restore, src/platform/db/erasures.ts). The caller holds the person's row (and the memberships') locked in this transaction. See personal.ts for what is erased and what stays.
export const FORMER = 'Former member'

// Every sign-in this person had, not only the one linked now: a person who was unlinked before the erasure has no user_id on the record, but their linking is in the history
// (member.linked is written by the person themselves, so its actor is the sign-in). A sign-in that another record uses now is left out. shortcut: a link made after the backup that a
// restore brought back is not in that history, so a person unlinked in that gap keeps their name copies; the guide says so.
async function signIns(em: EntityManager, person: Person): Promise<string[]> {
  const linked = await em.find(AuditEntry, { action: 'member.linked', recordType: 'person', recordId: person.id }, { fields: ['actorId'] })
  const ids = [...new Set([person.userId, ...linked.map((e) => e.actorId)].filter((id): id is string => !!id))]
  const usedByOthers = new Set((await em.find(Person, { userId: { $in: ids }, id: { $ne: person.id } }, { fields: ['userId'] })).map((p) => p.userId))
  return ids.filter((id) => !usedByOthers.has(id))
}

export async function anonymisePerson(em: EntityManager, person: Person): Promise<void> {
  const id = person.id
  const userId = person.userId ?? null
  const user = userId ? await em.findOne(User, { id: userId }, { refresh: true }) : null
  const emails = [person.email, user?.email].filter((e): e is string => !!e)
  const names = await signIns(em, person)
  person.firstName = FORMER
  person.lastName = `#${id.slice(0, 8)}`
  person.knownAs = null
  person.email = null
  person.userId = null
  person.anonymisedAt ??= new Date()
  await em.nativeUpdate(Membership, { personId: id }, { linkedAt: null })
  if (emails.length) {
    await em.nativeDelete(Invitation, { email: { $in: emails } })
    await em.nativeDelete(SignInChallenge, { email: { $in: emails } })
  }
  if (userId) {
    if (user) { user.email = `erased-${userId}@erased.invalid`; user.appearOffline = false }
    await em.nativeDelete(Session, { userId })
    await em.nativeDelete(Notice, { userId })
  }
  if (names.length) {
    await renameAdder(em, names, FORMER)
    await em.nativeUpdate(PersonLevel, { setByUserId: { $in: names } }, { setByName: FORMER })
    await em.nativeUpdate(MembershipStatus, { setByUserId: { $in: names } }, { setByName: FORMER })
    await em.nativeUpdate(AuditEntry, { actorId: { $in: names } }, { actorName: FORMER })
  }
  await em.flush()
}
