import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther } from '../../platform/db'
import type { Entry } from '../audit/service'
import { isRank } from '../levels/ladder'
import { memberAccess } from '../members/access'
import { Membership, Person } from '../members/entities'
import { refuse, type Officer } from '../members/shared'
import { openBodies } from '../offices/bodies'
import { InstallationSettings } from '../lodge/installation'
import { Office } from '../offices/entities'
import { forbidden, heldHere, holdings } from '../offices/guard'
import { ADMIN_OFFICE_ID, type Body } from '../offices/permissions'
import { File, FileUpload } from './entities'
import { DEFAULT_QUOTA } from './upload-rules'

// What service.ts (moving, editing, removing) and uploads.ts (adding) share: the words of a title and a description, the degree, and the officer's own degree read after the lock.
// Not a service: nothing here is exported for a caller to act with.
// Control characters and the bidirectional override characters (U+202A to U+202E, U+2066 to U+2069), which could make a title read differently from what it is.
const TITLE_BAD = /[\p{Cc}‪-‮⁦-⁩]/u
// A description: empty is null, at most 500 characters, no control or bidi characters (line breaks and tabs are allowed). BAD_INPUT otherwise.
export const description = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (text.length > 500 || /[\p{Cc}‪-‮⁦-⁩]/u.test(text.replace(/[\r\n\t]/g, ' '))) throw refuse('BAD_INPUT')
  return text || null
}
// A title: required, at most 150 characters, no control or bidi characters. BAD_INPUT otherwise.
export function title(value: unknown): string {
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (!text || text.length > 150 || TITLE_BAD.test(text)) throw refuse('BAD_INPUT')
  return text
}
// A degree 1 to 4 from input; BAD_INPUT for anything else, including booleans and empty text.
export const degree = (value: unknown): number => { const n = Number(value); if (typeof value === 'boolean' || value === '' || !isRank(n)) throw refuse('BAD_INPUT'); return n }
// Turns a lost race (another change committed first) into CHANGED; rethrows anything else.
export const retry = (error: unknown): never => { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
// The audit entry for a file action: ids and the degree that may see it, never a title or name.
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

// The quota: what the live files and the open reservations add up to, against the limit. Used by adding a file (uploads.ts) and by the PDF of minutes (generated.ts); both lock the Administrator office row first.
// shortcut: the live sizes are added up here, not by the database, so a start reads one number per file; upgrade to a SUM in src/platform/db if a lodge keeps tens of thousands of files.
export async function usage(em: EntityManager, except?: string): Promise<{ used: number; quota: number }> {
  const quota = (await em.findOne(InstallationSettings, { slot: 1 }))?.filesQuotaBytes ?? DEFAULT_QUOTA
  const live = await em.find(File, { removedAt: null }, { fields: ['size'], disableIdentityMap: true })
  const open = await em.find(FileUpload, { state: { $in: ['open', 'finishing'] }, ...(except ? { id: { $ne: except } } : {}) }, { fields: ['reserved'], disableIdentityMap: true })
  return { used: live.reduce((s, f) => s + Number(f.size), 0) + open.reduce((s, u) => s + Number(u.reserved), 0), quota }
}
// The Administrator office row always exists, so locking it serialises every change to the quota's sum.
export const lockAdmin = (em: EntityManager) => em.findOne(Office, { id: ADMIN_OFFICE_ID }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
