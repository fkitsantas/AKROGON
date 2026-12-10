import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import { InstallationSettings } from '../lodge/installation'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings, requirePermission } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Membership, Person } from './entities'
import { contactsOn, officer, refuse, uuid } from './shared'

// A member's phone and address (#144; owner's decision of 10 December 2026): optional, off until the body switches them on, seen and changed only with members.contact.view in that body (never by the
// Administrator office), never written into the history (an entry names the boxes, not what is in them), erased with the person (anonymise.ts) and part of the person's own data (personal.ts).
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, OFF (the body does not keep contact details), CHANGED.
/**
 * A person's phone and address as held for one body.
 */
export type Contacts = { phone: string | null; address: string | null }
const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
// Trims the text and joins runs of spaces; an empty value is null. (A 400-character box is the address: its line breaks become spaces.) Anything too long, or with control characters, is BAD_INPUT.
const clean = (value: unknown, max: number): string | null => {
  if (value === undefined || value === null || value === '') return null
  const v = typeof value === 'string' ? value.trim().replace(/[ \t]+/g, ' ') : ''
  if (!v || v.length > max || !TEXT.test(max === 400 ? v.replace(/\r?\n/g, ' ') : v)) throw refuse('BAD_INPUT')
  return v
}

// Whether the body keeps contact details at all, for the page. Needs members.contact.view or settings.edit in the body.
export async function contactSetting(body: Body): Promise<boolean> {
  await requirePermission('settings.edit', body)
  return contactsOn(await entityManager(), body)
}

// The Secretary (settings.edit) switches the body's contact details on or off. Switching off keeps what is stored but nothing shows it and nothing writes to it; erasure still clears it.
export async function setContactSetting(body: Body, on: unknown): Promise<void> {
  const actor = await requirePermission('settings.edit', body)
  if (typeof on !== 'boolean') throw refuse('BAD_INPUT')
  try {
    await audited(actor, async (em: EntityManager) => {
      const row = (await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })) ?? em.create(InstallationSettings, { slot: 1, look: 'full', updatedAt: new Date() })
      if (!(await heldHere(em, await holdings(em, actor.id as string, LockMode.PESSIMISTIC_READ), body)).has('settings.edit')) throw forbidden()
      if (body === 'lodge') row.contactsLodge = on; else row.contactsChapter = on
      await em.flush()
      return { result: undefined, entry: { action: 'member.contacts.switched', recordType: 'installation_settings', recordId: crypto.randomUUID(), body, changes: { contacts: { from: !on, to: on } } } }
    })
  } catch (error) { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
}

// A member's contact details, for an officer with members.contact.view. A member this body erased has none.
export async function getContacts(body: Body, personId: unknown): Promise<Contacts & { on: boolean }> {
  await officer('members.contact.view', body)
  const id = uuid(personId), em = await entityManager()
  const [person, membership, on] = await Promise.all([em.findOne(Person, { id }), em.findOne(Membership, { personId: id, body }), contactsOn(em, body)])
  if (!person || !membership || person.anonymisedAt) throw refuse('NOT_FOUND')
  return on && !membership.erasedAt ? { on, phone: person.phone ?? null, address: person.address ?? null } : { on, phone: null, address: null }
}

// Change them (empty clears). The entry names the boxes that changed, never what is in them.
export async function setContacts(body: Body, personId: unknown, input: Record<string, unknown>): Promise<void> {
  const actor = await officer('members.contact.view', body)
  const id = uuid(personId), phone = clean(input.phone, 40), address = clean(input.address, 400)
  try {
    await audited(actor, async (em: EntityManager) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!membership || membership.erasedAt) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.contact.view')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      if (!(await contactsOn(em, body))) throw refuse('OFF')
      const person = await em.findOne(Person, { id })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      const fields = [person.phone !== phone && 'phone', person.address !== address && 'address'].filter(Boolean).join(', ')
      person.phone = phone; person.address = address
      await em.flush()
      return { result: undefined, entry: { action: 'member.contacts.set', recordType: 'person', recordId: id, body, changes: { details: { from: null, to: fields || 'nothing changed' } } } }
    })
  } catch (error) { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
}
