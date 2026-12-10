import 'server-only'
import { entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import type { Body } from '../offices/permissions'
import { toCsv } from './csv'
import { Membership, MembershipStatus, Person } from './entities'
import { contactsOn, officer } from './shared'
import { requirePermission } from '../offices/guard'

// The members of a body as a file (#144). members.view in the body, checked here. Phone and address only when the body keeps them and the officer holds members.contact.view, no member this body erased or whose record was
// anonymised, and every cell safe against a spreadsheet's formulas (csv.ts). One entry in the history says that the list was taken, with the count and no name.
export async function exportMembers(body: Body): Promise<{ csv: string; count: number }> {
  const actor = await officer('members.view', body)
  const em = await entityManager()
  // Phone and address only when the body keeps them AND the officer may see them (members.contact.view); otherwise no such columns.
  const withContacts = (await contactsOn(em, body)) && (await requirePermission('members.contact.view', body).then(() => true, () => false))
  const memberships = await em.find(Membership, { body, erasedAt: null })
  const ids = memberships.map((m) => m.personId)
  const people = new Map((await em.find(Person, { id: { $in: ids }, anonymisedAt: null, deletedAt: null })).map((p) => [p.id, p]))
  const since = new Map<string, string>() // the earliest status row of each membership
  for (const s of await em.find(MembershipStatus, { membershipId: { $in: memberships.map((m) => m.id) } }, { fields: ['membershipId', 'startsOn'] })) if (!since.has(s.membershipId) || s.startsOn < since.get(s.membershipId)!) since.set(s.membershipId, s.startsOn)
  const rows = memberships.flatMap((m) => { const p = people.get(m.personId); return p ? [[p.firstName, p.lastName, p.knownAs, m.membershipNumber, m.currentStatus, since.get(m.id) ?? null, ...(withContacts ? [p.phone, p.address] : [])]] : [] })
    .sort((a, b) => String(a[1]).toLocaleLowerCase('en').localeCompare(String(b[1]).toLocaleLowerCase('en'), 'en') || String(a[0]).localeCompare(String(b[0]), 'en'))
  await audited(actor, async () => ({ result: undefined, entry: { action: 'member.exported', recordType: 'membership', recordId: crypto.randomUUID(), body, changes: { details: { from: null, to: `${rows.length} members` } } } }))
  return { csv: toCsv([['First name', 'Last name', 'Known as', 'Membership number', 'Status', 'Member since', ...(withContacts ? ['Phone', 'Address'] : [])], ...rows]), count: rows.length }
}
