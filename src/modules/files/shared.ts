import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther } from '../../platform/db'
import type { Entry } from '../audit/service'
import { isRank } from '../levels/ladder'
import { memberAccess } from '../members/access'
import { Membership, Person } from '../members/entities'
import { refuse, type Officer } from '../members/shared'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'

// What service.ts (moving, editing, removing) and uploads.ts (adding) share: the words of a title and a description, the degree, and the officer's own degree read after the lock.
// Not a service: nothing here is exported for a caller to act with.
const TITLE_BAD = /[\p{Cc}‪-‮⁦-⁩]/u
export const description = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (text.length > 500 || /[\p{Cc}‪-‮⁦-⁩]/u.test(text.replace(/[\r\n\t]/g, ' '))) throw refuse('BAD_INPUT')
  return text || null
}
export function title(value: unknown): string {
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (!text || text.length > 150 || TITLE_BAD.test(text)) throw refuse('BAD_INPUT')
  return text
}
export const degree = (value: unknown): number => { const n = Number(value); if (typeof value === 'boolean' || value === '' || !isRank(n)) throw refuse('BAD_INPUT'); return n }
export const retry = (error: unknown): never => { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
export const entry = (action: string, id: string, body: Body, visibleRank: number): Entry => ({ action, recordType: 'file', recordId: id, body, visibleRank })

// Inside the transaction, after the lock: the officer still holds files.manage in the body, the body is open, and they are a linked member with a degree. Returns that degree.
export async function myDegree(em: EntityManager, actor: Officer, body: Body): Promise<number> {
  const person = await em.findOne(Person, { userId: actor.id, anonymisedAt: null, deletedAt: null })
  if (person) await em.findOne(Membership, { personId: person.id, body }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true }) // a degree being changed finishes first
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('files.manage')) throw forbidden()
  if (!(await openBodies(em)).includes(body)) throw forbidden()
  const access = await memberAccess(em, actor.id, body)
  if (!access || access.rank < 1) throw forbidden()
  return access.rank
}
