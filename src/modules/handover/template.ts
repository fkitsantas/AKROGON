import type { EntityManager } from '@mikro-orm/core'
import { HandoverItem } from '../offices/entities'

// The checklist of a handover, made from this template when the handover starts (docs/office-and-handover-model.md, "Handover checklist"). A code
// constant until a lodge can edit templates. `required` items are tracked and never delay the transfer of access.
type Item = { title: string; required: boolean }
const GENERIC: Item[] = [{ title: 'Records and papers passed on', required: false }, { title: 'Passwords and devices checked', required: true }]
/**
 * Checklist items by office name.
 */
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
/**
 * The checklist for an office name; a generic one for any other.
 */
export const itemsFor = (officeName: string): Item[] => TEMPLATES[officeName] ?? GENERIC

/**
 * Adds the checklist rows to a handover in the caller's transaction. Returns how many. No permission check: the handover engine has made it.
 */
export function createItems(em: EntityManager, transferId: string, officeName: string): number {
  const items = itemsFor(officeName)
  items.forEach((item, i) => em.create(HandoverItem, { transferId, title: item.title, required: item.required, sortOrder: i + 1, completedBy: null, completedAt: null, acceptedRiskBy: null, note: null }))
  return items.length
}
