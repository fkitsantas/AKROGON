import 'server-only'
import { ADMIN_OFFICE_ID } from '../../modules/offices/permissions'
import { officesHeld } from '../../modules/offices/shell'
import type { Me } from './words'

// What THIS person holds, to decide what is shown first. Display only: every service checks its own permission again.
export async function whoAmI(person: { id: string; email: string }): Promise<Me> {
  const held = await officesHeld(person.id).catch(() => [])
  return {
    email: person.email,
    manage: held.some((h) => h.body !== 'chapter' && h.permissions.includes('transfers.manage')), // the page is the lodge's until the chapter has its own
    holds: new Set(held.filter((h) => h.capacity === 'holder').map((h) => h.id)),
    adminReplace: held.some((h) => h.id === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.permissions.includes('offices.manage')),
  }
}
