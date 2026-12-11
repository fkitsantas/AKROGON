import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { columnExists } from '../../platform/db/restore'
import { LodgeSettings } from '../lodge/entities'
import { Office } from './entities'
import { ADMIN_OFFICE_ID, HEAD_ROLES, isBody, openFrom, type Body, type Scope } from './permissions'

// The one place that says which body an office is in (docs/research/craft-and-royal-arch-design.md). The body of an office is read only through here, so that the
// Administrator office, which belongs to the whole installation and not to the body its row says, is never taken for a lodge office. A body never changes once
// an office is made, so a scope read before a lock is the scope after it.

/**
 * Slot 1 of lodge_settings is the lodge's, slot 2 the chapter's.
 */
export const slotOf = (body: Body): 1 | 2 => (body === 'lodge' ? 1 : 2)

/**
 * The scope of an office already read: the Administrator office is 'installation' by its fixed id, any other is its body.
 */
export const scopeOf = (office: Pick<Office, 'id' | 'body'>): Scope => (office.id === ADMIN_OFFICE_ID ? 'installation' : isBody(office.body) ? office.body : 'lodge')
/**
 * The body whose name an email or a page may use for a scope: the Administrator's is the lodge's, as it always was.
 */
export const asBody = (scope: Scope | null): Body => (scope === 'chapter' ? 'chapter' : 'lodge')

/**
 * null: there is no such office. Callers that have not yet checked permission turn that into 'installation', which only a person who holds the permission in some body
 * passes, and then answer NOT_FOUND: whoever may not look is refused before they learn whether the id exists.
 */
export async function bodyOfOffice(em: EntityManager, officeId: string): Promise<Scope | null> {
  if (officeId === ADMIN_OFFICE_ID) return 'installation'
  const office = await em.findOne(Office, { id: officeId }, { fields: ['id', 'body'] })
  return office ? scopeOf(office) : null
}
// The scope of an office, with the installation as the answer when it cannot be found.
export const scopeOfOffice = async (officeId: string, em?: EntityManager): Promise<Scope> => (await bodyOfOffice(em ?? (await entityManager()), officeId)) ?? 'installation'

/**
 * The offices of a body, and the Administrator's only when asked for: it belongs to none (its row says 'lodge', so it is left out of the body's branch by id), so a caller adds it only for a person who holds the permission in 'installation'.
 * `lock`: each row is locked for writing, in id order (the order of the offices service), and read again from the database.
 */
export const officesOfBody = (em: EntityManager, body: Body, options: { archived?: boolean; admin?: boolean; lock?: boolean } = {}) =>
  em.find(Office, { $or: [{ body, id: { $ne: ADMIN_OFFICE_ID } }, ...(options.admin ? [{ id: ADMIN_OFFICE_ID }] : [])], ...(options.archived === false ? { archivedAt: null } : {}) },
    options.lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { id: 'asc' } } : {})

/**
 * Which of these offices are in which scope, in one query.
 */
export async function scopesOf(em: EntityManager, officeIds: string[]): Promise<Map<string, Scope>> {
  const wanted = [...new Set(officeIds)].filter((id) => id !== ADMIN_OFFICE_ID)
  const rows = wanted.length ? await em.find(Office, { id: { $in: wanted } }, { fields: ['id', 'body'] }) : []
  return new Map<string, Scope>([[ADMIN_OFFICE_ID, 'installation'], ...rows.map((o) => [o.id, scopeOf(o)] as [string, Scope])])
}

/**
 * The bodies that are open: a row of lodge_settings that has not been closed. No row at all is the lodge: a lodge that has not saved its settings yet is open, and a
 * chapter has its row from the day it is made. Never throws for the want of rows.
 */
export async function openBodies(em?: EntityManager): Promise<Body[]> {
  let rows: Pick<LodgeSettings, 'slot' | 'closedAt'>[]
  try { rows = await (em ?? (await entityManager())).find(LodgeSettings, {}, { fields: ['slot', 'closedAt'] }) } catch (error) {
    // After an update and before its migration is applied the column is not there yet: the installation is the lodge alone, as it was. Any other failure is an error.
    if (await columnExists('lodge_settings', 'closed_at')) throw error
    return ['lodge']
  }
  return openFrom(rows)
}

/**
 * The head of a body, for the one office whose approval a handover asks for: the Master of the lodge, found by its role and never by its name (an office with no
 * role is not guessed at): the Master of the lodge, the First Principal of the chapter. A body with none seated falls back to the Administrator office, as a lodge without a Master does. (Names are only unique in a body, so the body is always part of the question.)
 */
export const officeByHead = (em: EntityManager, scope: Scope) => em.findOne(Office, { body: asBody(scope), role: { $in: [...HEAD_ROLES] }, archivedAt: null })
