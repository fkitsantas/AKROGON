import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited } from '../audit/service'
import { LodgeSettings } from '../lodge/entities'
import { lodgeZone } from '../lodge/zone'
import { openBodies, slotOf } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { MAX_BYTES, MAX_ROWS, parseCsv } from './csv'
import { checkRows, guessMapping, readMapping, type GoodRow, type Mapping, type RowError } from './import-rows'
import { Membership, MembershipStatus, Person } from './entities'
import { contactsOn, officer, refuse } from './shared'

// Import the members of a body from a spreadsheet file (#144, docs/research/plan-members-import-export-candidates.md). The file is text in memory: it is read, checked and forgotten, never stored.
// Both functions need members.create in the body and check it themselves. The same check runs for the preview and for the import, and the import runs it again inside the transaction,
// after the body's settings row is locked (so two imports at once are one after the other, and the second sees the first one's addresses). One bad row refuses the whole file.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT (no file or no mapping), BAD_FILE (cannot be read), TOO_BIG, NOTHING (no row), HAS_ERRORS (nothing was imported), CHANGED (another change got there first). Row errors carry no value.
// At most this many row errors are shown; `moreErrors` counts the rest.
export const SHOWN_ERRORS = 100
export type ImportPreview = { contacts: boolean; headers: string[]; mapping: Mapping; rows: number; sample: string[][]; good: number; errors: RowError[]; moreErrors: number }

// Checks size and shape of the file text: BAD_INPUT when empty, TOO_BIG over the byte or row limit, BAD_FILE (from parseCsv) when it cannot be read.
function read(csv: unknown): string[][] {
  if (typeof csv !== 'string' || !csv.trim()) throw refuse('BAD_INPUT')
  if (new TextEncoder().encode(csv).length > MAX_BYTES) throw refuse('TOO_BIG')
  const rows = parseCsv(csv)
  if (rows.length < 1) throw refuse('BAD_INPUT')
  if (rows.length - 1 > MAX_ROWS) throw refuse('TOO_BIG')
  return rows
}
// Addresses already on file, in small letters, in any body: a person who is a member of the other body is added from the suggestions, not made twice. An erased person's address is gone with the name.
const addressesOnFile = async (em: EntityManager) => new Set((await em.find(Person, { email: { $ne: null }, anonymisedAt: null }, { fields: ['email'] })).map((p) => (p.email as string).toLowerCase()))

// What the file would do, and nothing else: the headings, the guessed or chosen columns, a few rows, and the errors row by row. `mapping` holds the form's `map_<field>` values; without it the guess is used.
export async function previewImport(body: Body, csv: unknown, mapping?: Record<string, unknown>): Promise<ImportPreview> {
  await officer('members.create', body)
  const rows = read(csv), headers = rows[0]!
  const em = await entityManager(), contacts = await contactsOn(em, body)
  const map = withoutContacts(mapping ? readMapping((n) => mapping[n], headers.length) : guessMapping(headers), contacts)
  const base = { contacts, headers, rows: rows.length - 1, sample: rows.slice(1, 4).map((r) => headers.map((_, i) => r[i] ?? '')) }
  if (!map || map.firstName === undefined || map.lastName === undefined) return { ...base, mapping: map ?? guessMapping(headers), good: 0, errors: [], moreErrors: 0 }
  const { good, errors } = checkRows(rows, map, dayKey(new Date(), await lodgeZone()), await addressesOnFile(em))
  return { ...base, mapping: map, good: good.length, errors: errors.slice(0, SHOWN_ERRORS), moreErrors: Math.max(0, errors.length - SHOWN_ERRORS) }
}

// Phone and address are only taken when the body keeps contact details; otherwise those columns are ignored.
const withoutContacts = (map: Mapping | null, on: boolean): Mapping | null => { if (!map || on) return map; const { phone: _p, address: _a, ...rest } = map; return rest }

/**
 * Imports every row as a new person with an active membership of the body, or none (one bad row refuses the file).
 * Needs members.create in the body, read again after the settings row is locked. One audit entry holds the count only.
 */
export async function importMembers(body: Body, csv: unknown, mapping: Record<string, unknown>): Promise<{ imported: number }> {
  const actor = await officer('members.create', body)
  const rows = read(csv), asked = readMapping((n) => mapping[n], rows[0]!.length)
  if (!asked) throw refuse('BAD_INPUT')
  const today = dayKey(new Date(), await lodgeZone())
  try {
    return await audited(actor, async (em: EntityManager) => {
      await em.findOne(LodgeSettings, { slot: slotOf(body) }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) // first: one import of a body at a time
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.create')) throw forbidden()
      const map = withoutContacts(asked, await contactsOn(em, body)) as Mapping
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      const { good, errors } = checkRows(rows, map, today, await addressesOnFile(em))
      if (errors.length) throw refuse('HAS_ERRORS')
      if (!good.length) throw refuse('NOTHING')
      for (const g of good as GoodRow[]) {
        const person = em.create(Person, { firstName: g.firstName, lastName: g.lastName, knownAs: g.knownAs, email: g.email, phone: g.phone, address: g.address })
        const membership = em.create(Membership, { personId: person.id, body, membershipNumber: g.number, currentStatus: 'active' })
        em.create(MembershipStatus, { membershipId: membership.id, status: 'active', startsOn: g.startsOn, endsOn: null, reasonCode: null, activeMarker: 1, setByUserId: actor.id, setByName: actor.name })
      }
      await em.flush()
      // The one entry holds the count only, never a name or an address.
      return { result: { imported: good.length }, entry: { action: 'member.imported', recordType: 'membership', recordId: crypto.randomUUID(), body, changes: { details: { from: null, to: `${good.length} members, from a file` } } } }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
