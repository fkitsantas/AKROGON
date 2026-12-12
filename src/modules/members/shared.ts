import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { InstallationSettings } from '../lodge/installation'
import type { Actor } from '../audit/service'
import { forbidden, requirePermission } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'

// What the members services share (docs/research/plan-members-and-files.md, sections 4 and 5). Kept out of service.ts and status.ts so that no helper is a service function.
// Builds the error every service throws: the message is the code, and `code` is what pages read.
export const refuse = (code: string) => Object.assign(new Error(code), { code })
// The membership statuses, as stored. `honorary` and `active` are in good standing; the rest do not open the members' area.
export const STATUSES = ['active', 'suspended', 'resigned', 'ceased', 'excluded', 'deceased', 'transferred_out', 'honorary'] as const
// Why a status was changed: a code, never free text. The words are in src/app/(members)/members/messages.ts.
export const REASONS = ['own_request', 'non_payment', 'lodge_decision', 'grand_lodge_decision', 'not_known', 'other'] as const
// Which status may follow which. A deceased member's membership is closed for good; the others that ended may come back (a new status row on the same membership).
const ENDED = ['resigned', 'ceased', 'excluded', 'deceased', 'transferred_out']
export const MOVES: Record<string, readonly string[]> = {
  active: ['honorary', 'suspended', ...ENDED], honorary: ['active', 'suspended', ...ENDED], suspended: ['active', ...ENDED],
  resigned: ['active'], ceased: ['active'], excluded: ['active'], transferred_out: ['active'], deceased: [],
}
// The statuses that end a member's access (every ended status).
export const ENDS_ACCESS = ENDED
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
// One line of free text: trimmed, inner spaces folded, no control or format characters, at most `max` long; null when empty and not `required`, else BAD_INPUT.
export const text = (value: unknown, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === '') { if (required) throw refuse('BAD_INPUT'); return null }
  const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!clean || clean.length > max || !TEXT.test(clean)) throw refuse('BAD_INPUT')
  return clean
}
// A well-formed id, or NOT_FOUND: a malformed id is treated as an id that does not exist.
export const uuid = (value: unknown): string => { if (typeof value !== 'string' || !UUID.test(value)) throw refuse('NOT_FOUND'); return value }
// A day that exists, 'YYYY-MM-DD', not in the future and not before the first lodge of the English constitution (1717).
export const day = (value: unknown, today: string): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value || value > today || value < '1717-01-01') throw refuse('BAD_INPUT')
  return value
}

// A signed-in person who acts. The pilot secret passes the guard while nobody is Administrator, but it is not a person and may not run members.
export type Officer = Actor & { id: string }
// Checks `permission` in `body` (FORBIDDEN otherwise) and returns the acting person. Services call it first, then read the permission again after taking their locks.
export async function officer(permission: 'members.view' | 'members.create' | 'members.status' | 'members.invite' | 'members.delete' | 'members.contact.view' | 'candidates.manage' | 'levels.set' | 'files.manage' | 'minutes.manage' | 'clearance.manage', body: Body): Promise<Officer> {
  if (!isBody(body)) throw forbidden()
  const actor = await requirePermission(permission, body)
  if (actor.kind !== 'person' || !actor.id) throw forbidden()
  return actor as Officer
}


// Does this body keep its members' phone and address? Off until the body's Secretary switches it on (contacts.ts). Read only: the services that write or show contact data check it first.
export async function contactsOn(em: EntityManager, body: Body): Promise<boolean> {
  const row = await em.findOne(InstallationSettings, { slot: 1 }, { fields: ['contactsLodge', 'contactsChapter'] })
  return !!(body === 'lodge' ? row?.contactsLodge : row?.contactsChapter)
}
