import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { requireRecentCode } from '../auth/session'
import { lodgeZone } from '../lodge/zone'
import { Membership, Person } from '../members/entities'
import { day, officer, type Officer, refuse, uuid } from '../members/shared'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { PersonLevel, PersonTitle } from './entities'
import { isRank, rankName } from './ladder'
import { ranksOf } from './rank'
import { isOverride, styleFor } from './titles'

// Degrees (levels) and titles of the members of a body (docs/research/plan-members-and-files.md, section 7). Every function checks its permission itself, in the body it is
// given. Nobody sets, voids or retitles their own: the person is the one whose record is linked to the actor's sign-in, read from the database and never from input; and a row that
// the linked sign-in set counts for nothing anyway (rank.ts). An officer may set a degree above their own: there is no cap, because a new body starts with no degrees. The membership
// row is locked first, then what decides is read again (permission, open body, person, self). Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, CONFIRM (the top degree
// needs `confirm: 'yes'`), SIGN_IN_AGAIN and CHANGED. The audit entries name the fields, never the degree or the title, so the history does not carry them.
export const VOID_REASONS = ['mistake', 'not_confirmed', 'other'] as const
const SOURCES = ['here', 'elsewhere'] as const

// What decides, read again after the lock on the member's membership.
async function guardedTarget(em: EntityManager, actor: Officer, body: Body, personId: string): Promise<Person> {
  const membership = await em.findOne(Membership, { personId, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  if (!membership || membership.erasedAt) throw refuse('NOT_FOUND')
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('levels.set')) throw forbidden()
  if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
  const person = await em.findOne(Person, { id: personId })
  if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
  if (person.userId && person.userId === actor.id) throw forbidden() // never one's own, through any office
  return person
}
const entry = (action: string, row: { id: string }, body: Body, fields: string): Entry => ({ action, recordType: 'person_level', recordId: row.id, body, changes: { details: { from: null, to: fields } } })
const retry = (error: unknown): never => { if (changedByOther(error)) throw refuse('CHANGED'); throw error }

// Record a degree of a member of the body. `rank` is 1 to 4; the top degree (Installed Master, First Principal's chair) needs `confirm: 'yes'`, because it opens the files of that degree.
export async function setLevel(body: Body, personId: unknown, rank: unknown, input: Record<string, unknown> = {}): Promise<{ id: string }> {
  const actor = await officer('levels.set', body)
  const id = uuid(personId), r = Number(rank)
  if (!isRank(r)) throw refuse('BAD_INPUT')
  const source = input.source === undefined || input.source === '' ? 'here' : input.source
  if (!(SOURCES as readonly unknown[]).includes(source)) throw refuse('BAD_INPUT')
  const today = dayKey(new Date(), await lodgeZone())
  const onDate = input.onDate === undefined || input.onDate === '' ? null : day(input.onDate, today)
  if (r === 4 && input.confirm !== 'yes') throw refuse('CONFIRM')
  await requireRecentCode()
  try {
    return await audited(actor, async (em) => {
      await guardedTarget(em, actor, body, id)
      const row = em.create(PersonLevel, { personId: id, body, degreeRank: r, onDate, source: source as string, setByUserId: actor.id, setByName: actor.name, setByOffice: actor.officeName, voidedAt: null, voidedByUserId: null, voidReason: null })
      await em.flush()
      return { result: { id: row.id }, entry: entry('member.level.set', row, body, onDate ? 'degree, source, date' : 'degree, source') }
    })
  } catch (error) { return retry(error) }
}

// Withdraw a recorded degree. The row stays, struck through for the officers; the degree is then the highest row that is left. A row already withdrawn is CHANGED.
export async function voidLevel(body: Body, rowId: unknown, reason: unknown): Promise<void> {
  const actor = await officer('levels.set', body)
  const id = uuid(rowId)
  if (typeof reason !== 'string' || !(VOID_REASONS as readonly string[]).includes(reason)) throw refuse('BAD_INPUT')
  await requireRecentCode()
  const em0 = await entityManager()
  const found = await em0.findOne(PersonLevel, { id, body }, { fields: ['id', 'personId'] })
  if (!found) throw refuse('NOT_FOUND') // a row of the other body is no such row
  try {
    await audited(actor, async (em) => {
      await guardedTarget(em, actor, body, found.personId)
      const done = await em.nativeUpdate(PersonLevel, { id, body, voidedAt: null }, { voidedAt: new Date(), voidedByUserId: actor.id, voidReason: reason })
      if (done !== 1) throw refuse('CHANGED')
      return { result: undefined, entry: entry('member.level.voided', { id }, body, 'reason') }
    })
  } catch (error) { retry(error) }
}

// Choose a style for the member (a Grand rank), or `null` to go back to the one the degree suggests. From the short list of the body only.
export async function setTitle(body: Body, personId: unknown, override: unknown): Promise<void> {
  const actor = await officer('levels.set', body)
  const id = uuid(personId)
  const chosen = override === null || override === undefined || override === '' ? null : override
  if (chosen !== null && !isOverride(body, chosen)) throw refuse('BAD_INPUT')
  try {
    await audited(actor, async (em) => {
      await guardedTarget(em, actor, body, id)
      const row = await em.findOne(PersonTitle, { personId: id, body })
      if (chosen === null) { if (row) em.remove(row) }
      else if (row) { row.override = chosen; row.setByUserId = actor.id; row.setAt = new Date() }
      else em.create(PersonTitle, { personId: id, body, override: chosen, setByUserId: actor.id })
      await em.flush()
      return { result: undefined, entry: { action: 'member.title.set', recordType: 'person_title', recordId: id, body, changes: { title: { from: null, to: chosen ? 'chosen' : 'cleared' } } } }
    })
  } catch (error) { retry(error) }
}

/**
 * One row of a member's degree history.
 */
export type DegreeRow = { id: string; rank: number; degree: string; onDate: string | null; source: string; setBy: string; setByOffice: string | null; voided: boolean }
/** A member's current degree, style and the history rows the viewer may see. */
export type Degree = { rank: number; degree: string; style: string; chosenStyle: string | null; history: DegreeRow[]; mayVoid: boolean }
// A member's degree, style and the history of the rows, for whoever may see the members of the body. Withdrawn rows are shown only to those who may set degrees.
export async function memberDegree(body: Body, personId: unknown): Promise<Degree> {
  const actor = await officer('members.view', body)
  const id = uuid(personId), em = await entityManager()
  const [person, membership] = await Promise.all([em.findOne(Person, { id }), em.findOne(Membership, { personId: id, body })])
  if (!person || !membership) throw refuse('NOT_FOUND')
  const mayVoid = (await heldHere(em, await holdings(em, actor.id), body)).has('levels.set')
  const [ranks, title, rows] = await Promise.all([ranksOf(em, [person], body), em.findOne(PersonTitle, { personId: id, body }), em.find(PersonLevel, { personId: id, body, ...(mayVoid ? {} : { voidedAt: null }) }, { orderBy: { createdAt: 'desc' } })])
  const rank = ranks.get(id) ?? 0
  return {
    rank, degree: rankName(body, rank), style: styleFor(body, rank, title?.override), chosenStyle: title?.override ?? null, mayVoid,
    history: rows.map((x) => ({ id: x.id, rank: x.degreeRank, degree: rankName(body, x.degreeRank), onDate: x.onDate ?? null, source: x.source, setBy: x.setByName, setByOffice: x.setByOffice ?? null, voided: !!x.voidedAt })),
  }
}
