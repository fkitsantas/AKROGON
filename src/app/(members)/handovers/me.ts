import 'server-only'
import { ADMIN_OFFICE_ID } from '../../../modules/offices/permissions'
import type { Body } from '../../../modules/offices/permissions'
import { officesHeld } from '../../../modules/offices/shell'
import type { Me } from './words'

// What THIS person holds, to decide what is shown first. Display only: every service checks its own permission again.
/** What the page needs to know about the person: whether they manage handovers in the body, which offices they hold, and whether they may stand in for a holder. */
export async function whoAmI(person: { id: string; email: string }, body: Body = 'lodge'): Promise<Me> {
  const held = await officesHeld(person.id).catch(() => [])
  return {
    email: person.email,
    manage: held.some((h) => (h.body === body || h.body === 'installation') && h.permissions.includes('transfers.manage')), // in the body of the page; the Administrator's seat belongs to every body
    holds: new Set(held.filter((h) => h.capacity === 'holder').map((h) => h.id)),
    adminReplace: held.some((h) => h.id === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.permissions.includes('offices.manage')),
  }
}
