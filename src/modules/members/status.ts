import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { Session } from '../auth/entities'
import { requireRecentCode } from '../auth/session'
import { lodgeZone } from '../lodge/zone'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Membership, MembershipStatus, Person } from './entities'
import { cutReplyLinks } from '../meetings/links'
import { day, ENDS_ACCESS, MOVES, officer, type Officer, REASONS, refuse, STATUSES, uuid } from './shared'

// The end of a membership, and its return (docs/research/plan-members-and-files.md, section 5). The reason is a code, never free text. Errors have a `code`: FORBIDDEN, NOT_FOUND,
// BAD_INPUT, BAD_TRANSITION (not possible from the status the member has now, which is also what the loser of two changes at once is told), SIGN_IN_AGAIN (suspension and
// exclusion need a code entered in the last 15 minutes) and CHANGED. One transaction, in this order: the membership row is locked, the permission is read again, the
// current status row is ended, the new one inserted, the copy on the membership written, and the audit entry. What a status opens elsewhere (files, later) is read from
// the membership on every request, so nothing is done here for it. A Craft suspension or exclusion also suspends the person in the chapter (Regulation 72) unless the officer
// says the authority has declared otherwise (`chapter: 'authority_declared'`) or does not hold members.status there; a chapter suspension never touches the lodge.
// The audit entry names the fields that were set, never their values.
const SENSITIVE = ['suspended', 'excluded']
const goodStanding = (status: string) => status === 'active' || status === 'honorary'

// What `move` hands back: the audit entry to write and the person's sign-in, if any.
type Done = { entry: Entry; userId: string | null }
// Changes one body's status under the membership lock. The caller owns the transaction; no officer may change their own membership.
async function move(em: EntityManager, actor: Officer, body: Body, personId: string, to: string, on: string, reason: string | null): Promise<Done> {
  const membership = await em.findOne(Membership, { personId, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  if (!membership || membership.erasedAt) throw refuse('NOT_FOUND') // a body that erased the person (#134) treats them like an anonymised one
  // After the lock, what decides is read again: the actor still holds the permission in this body, it is open, and the person is a real person.
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.status')) throw forbidden()
  if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
  const person = await em.findOne(Person, { id: personId })
  if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
  // No officer changes their own membership (owner's rule, as for degrees): another officer must, e.g. to lift one's own suspension.
  if (person.userId && person.userId === actor.id) throw forbidden()
  const current = await em.findOne(MembershipStatus, { membershipId: membership.id, activeMarker: 1 })
  if (!current || !MOVES[current.status]?.includes(to)) throw refuse('BAD_TRANSITION')
  if (on < current.startsOn) throw refuse('BAD_INPUT')
  current.endsOn = on
  current.activeMarker = null
  await em.flush() // the old row stops being current before the new one starts: one current row, always
  em.create(MembershipStatus, { membershipId: membership.id, status: to, startsOn: on, endsOn: null, reasonCode: reason, activeMarker: 1, setByUserId: actor.id, setByName: actor.name })
  membership.currentStatus = to
  if (ENDS_ACCESS.includes(to)) await cutReplyLinks(em, personId, body)
  await em.flush()
  const entry: Entry = { action: 'member.status', recordType: 'membership', recordId: membership.id, body, changes: { details: { from: null, to: reason ? 'status, reason, date' : 'status, date' } } }
  return { entry, userId: person.userId ?? null }
}

/**
 * Needs members.status in the body; suspension and exclusion also need a sign-in from the last 15 minutes. Refuses BAD_TRANSITION per `MOVES`.
 * A Craft suspension or exclusion also suspends the chapter membership unless `chapter: 'authority_declared'`. Returns what happened in the chapter.
 */
export async function changeStatus(body: Body, personId: unknown, to: unknown, input: Record<string, unknown> = {}): Promise<{ chapter: 'changed' | 'not-permitted' | 'none' }> {
  const actor = await officer('members.status', body)
  const id = uuid(personId)
  if (typeof to !== 'string' || !(STATUSES as readonly string[]).includes(to)) throw refuse('BAD_INPUT')
  const reason = input.reasonCode === undefined || input.reasonCode === '' || input.reasonCode === null ? null : (REASONS as readonly unknown[]).includes(input.reasonCode) ? (input.reasonCode as string) : (() => { throw refuse('BAD_INPUT') })()
  const chapter = input.chapter === undefined || input.chapter === '' ? 'with' : input.chapter
  if (chapter !== 'with' && chapter !== 'authority_declared') throw refuse('BAD_INPUT')
  if (SENSITIVE.includes(to)) await requireRecentCode()
  const today = dayKey(new Date(), await lodgeZone())
  const on = input.on === undefined || input.on === '' ? today : day(input.on, today)
  try {
    return await audited(actor, async (em) => {
      const main = await move(em, actor, body, id, to, on, reason)
      const entries = [main.entry]
      let result: 'changed' | 'not-permitted' | 'none' = 'none'
      if (body === 'lodge' && SENSITIVE.includes(to) && chapter === 'with') {
        // Locked after the lodge's row, always in this order, so two officers cannot wait for each other. A chapter suspension never takes the lodge's row.
        const other = await em.findOne(Membership, { personId: id, body: 'chapter' }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
        if (other && !other.erasedAt && goodStanding(other.currentStatus)) {
          if ((await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), 'chapter')).has('members.status') && (await openBodies(em)).includes('chapter')) {
            entries.push((await move(em, actor, 'chapter', id, 'suspended', on, reason)).entry)
            result = 'changed'
          } else result = 'not-permitted'
        }
      }
      // Sessions are read again on every request, so ending them is only tidiness: done when nothing else keeps the user in (another seat, another membership).
      if (ENDS_ACCESS.includes(to) && main.userId && !(await holdings(em, main.userId)).length && !(await em.count(Membership, { personId: id, body: { $ne: body }, linkedAt: { $ne: null }, currentStatus: { $in: ['active', 'honorary'] } }))) await em.nativeDelete(Session, { userId: main.userId })
      return { result: { chapter: result }, entry: entries }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
