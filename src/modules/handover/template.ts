import type { EntityManager } from '@mikro-orm/core'
import { Mailbox } from '../mailbox/entities'
import { HandoverItem } from '../offices/entities'

// The checklist of a handover, made from this template when the handover starts (docs/office-and-handover-model.md, "Handover checklist"). A code
// constant until a lodge can edit templates. `required` items are tracked and never delay the transfer of access.
type Item = { title: string; required: boolean }
const GENERIC: Item[] = [{ title: 'Records and papers passed on', required: false }, { title: 'Passwords and devices checked', required: true }]
export const TEMPLATES: Record<string, Item[]> = {
  Secretary: [
    { title: 'Open tasks reviewed', required: false }, { title: 'Pending certificates noted', required: false },
    { title: 'Mailbox password changed and tested', required: true }, { title: 'Devices removed', required: true }, { title: 'Paper records passed on', required: false },
  ],
  Treasurer: [
    { title: 'Accounts and balances reviewed', required: false }, { title: 'Bank access changed or removed', required: true },
    { title: 'Outstanding payments noted', required: false }, { title: 'Paper records passed on', required: false },
  ],
  'Worshipful Master': [
    { title: 'Open matters passed on', required: false }, { title: 'Keys and regalia passed on', required: false }, { title: 'Passwords and devices checked', required: true },
  ],
}
export const itemsFor = (officeName: string): Item[] => TEMPLATES[officeName] ?? GENERIC

// One line for each mailbox the office owns (docs/research/plan-mailboxes.md): the outgoing holder checks that the mailbox's login is handed over and still works (a changed
// password is replaced on the Mailboxes screen). Required, so it is tracked like the other password lines, and it never delays the transfer of access. The address is the
// lodge's own; nothing of any mail is in it.
export async function createItems(em: EntityManager, transferId: string, officeName: string, officeId: string): Promise<number> {
  const items = [...itemsFor(officeName)]
  for (const box of await em.find(Mailbox, { officeId }, { orderBy: { address: 'asc' }, fields: ['address'] })) items.push({ title: `Mailbox ${box.address}: login handed over and still working`.slice(0, 200), required: true })
  items.forEach((item, i) => em.create(HandoverItem, { transferId, title: item.title, required: item.required, sortOrder: i + 1, completedBy: null, completedAt: null, acceptedRiskBy: null, note: null }))
  return items.length
}
