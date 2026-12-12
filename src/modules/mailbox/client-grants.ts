import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager, retrying } from '../../platform/db'
import { unseal } from '../../platform/credentials'
import { audited, type Entry } from '../audit/service'
import { User } from '../auth/entities'
import { addNotices } from '../notices/service'
import { Office, OfficeAssignment, OfficeTask } from '../offices/entities'
import { forbidden, holdings, personActor, requireSession } from '../offices/guard'
import { ADMIN_OFFICE_ID } from '../offices/permissions'
import { Mailbox, MailboxClientGrant } from './entities'
import { mutate, ofMailbox } from './officer'
import { refuse, uuid } from './schemas'

// Leave for one person to use one mailbox in their own mail client (#192; docs/mailbox-architecture.md, "The one exception"). The only place a mailbox password leaves the server for a browser.
//  - Only the Administrator office (and mailbox.connect in the mailbox's body, and a sign-in in the last 15 minutes) gives it to one person who holds the owner office, and may withdraw it.
//  - The person confirms on a page, then a POST (app/(members)/mail/[id]/client/reveal) shows the server, port, security, user name and password once. The answer is never cached and never stored.
//    Shown once: the first reveal marks the grant (revealed_at) and later ones are refused until the Administrator allows another view. The grant stays live, so leaving the office still ends it and adds the task.
//    Each reveal is audited in the same transaction as a notice to every Administrator. The password is in no history entry, notice, log or error.
//  - It ends by itself when the person no longer holds the owner office (endClientGrantsOfLeavers, called where a seat ends) and every reveal checks that again, so a missed hook shows nothing.
//  - Whenever one ends, the Administrator's office gets a task: the old mail client keeps working until the password is changed at the host.
// Errors have a `code`: FORBIDDEN, NOT_FOUND (also for a reveal without a live grant), BAD_INPUT, UNCHANGED, ARCHIVED, CHANGED, SIGN_IN_AGAIN, UNREADABLE, ALREADY_SHOWN (reveal).
export const TASK_TITLE = 'Change the mailbox password at the host and enter the new one in Akrogon'
const lockRead = { lockMode: LockMode.PESSIMISTIC_READ, refresh: true } as const

// Only the Administrator office gives, withdraws and allows again. mailbox.connect can be given to any office (the Secretary may have it), so it is not enough: with it alone a Secretary could give
// themself the permission and read the password. Read inside the transaction, under a shared lock, as the right to connect is.
async function administratorOnly(em: EntityManager, userId: string, lock?: typeof lockRead.lockMode): Promise<void> {
  if (!(await holdings(em, userId, lock)).some((h) => h.officeId === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.open)) throw forbidden()
}

// The Administrator office's task, once while one is open for the mailbox. The address is the lodge's own; no password is in it.
async function addPasswordTask(em: EntityManager, mailbox: { address: string }, by: string) {
  const notes = `Mailbox: ${mailbox.address}`
  if (await em.count(OfficeTask, { officeId: ADMIN_OFFICE_ID, title: TASK_TITLE, notes, status: 'open' })) return
  em.create(OfficeTask, { officeId: ADMIN_OFFICE_ID, title: TASK_TITLE, notes, status: 'open', createdBy: by, createdByOffice: null })
}

// Ends live grants, writing the entries and the Administrator's task. Call inside the transaction of the change.
async function endGrants(em: EntityManager, grants: MailboxClientGrant[], reason: string, by: string): Promise<Entry[]> {
  const entries: Entry[] = []
  const now = new Date()
  for (const g of grants) {
    if ((await em.nativeUpdate(MailboxClientGrant, { id: g.id, activeMarker: 1 }, { activeMarker: null, endedAt: now, endedReason: reason })) !== 1) continue
    const mailbox = await em.findOne(Mailbox, { id: g.mailboxId }, { fields: ['id', 'officeId', 'address'] })
    if (!mailbox) continue
    await addPasswordTask(em, mailbox, by)
    entries.push({ action: 'mailbox.client.ended', recordType: 'mailbox', recordId: mailbox.id, officeId: mailbox.officeId, changes: { grantee: { from: g.userId, to: null }, reason: { from: null, to: reason } } })
  }
  await em.flush()
  return entries
}

/**
 * For the places where a seat ends (a handover, ending an assignment, closing a body): ends the live grants of these people for the mailboxes of offices they no longer hold. Call after
 * the seats have ended, in the same transaction; the entries go with the change's own. No permission check: the change has made it.
 */
export async function endClientGrantsOfLeavers(em: EntityManager, userIds: Iterable<string>, by: string): Promise<Entry[]> {
  const ids = [...new Set(userIds)]
  if (!ids.length) return []
  const leaving: MailboxClientGrant[] = []
  for (const g of await em.find(MailboxClientGrant, { userId: { $in: ids }, activeMarker: 1 }, { refresh: true })) {
    const mailbox = await em.findOne(Mailbox, { id: g.mailboxId }, { fields: ['officeId'] })
    const office = mailbox && (await em.findOne(Office, { id: mailbox.officeId }, { fields: ['archivedAt'] }))
    if (!mailbox || office?.archivedAt || !(await em.count(OfficeAssignment, { officeId: mailbox.officeId, userId: g.userId, activeMarker: 1 }))) leaving.push(g)
  }
  return endGrants(em, leaving, 'left_office', by)
}

export type ClientGrantsView = { grants: { userId: string; email: string; since: string; shown: boolean }[]; holders: { userId: string; email: string }[] }
// For the Administrator's mailbox screen: who may use the mailbox in their own mail client, and who holds the owner office and could be given the leave.
export async function clientGrantsOf(idValue: unknown): Promise<ClientGrantsView> {
  const a = await ofMailbox(idValue)
  const em = await entityManager()
  await administratorOnly(em, a.actor.id)
  const grants = await em.find(MailboxClientGrant, { mailboxId: a.id, activeMarker: 1 }, { orderBy: { createdAt: 'asc' }, refresh: true })
  const holders = (await em.find(OfficeAssignment, { officeId: a.officeId, activeMarker: 1 }, { fields: ['userId'] })).map((h) => h.userId)
  const emails = new Map((await em.find(User, { id: { $in: [...new Set([...holders, ...grants.map((g) => g.userId)])] } }, { fields: ['id', 'email'] })).map((u) => [u.id, u.email]))
  return {
    grants: grants.map((g) => ({ userId: g.userId, email: emails.get(g.userId) ?? '', since: g.createdAt.toISOString(), shown: !!g.revealedAt })),
    holders: [...new Set(holders)].filter((id) => !grants.some((g) => g.userId === id)).map((id) => ({ userId: id, email: emails.get(id) ?? '' })),
  }
}

// Gives one person who holds the owner office the leave to use this mailbox in their own mail client. `input.user`: their user id.
export async function grantClientAccess(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const a = await ofMailbox(idValue)
  await requireSession(true)
  const userId = uuid(input.user)
  await mutate(a, async (em, office) => {
    await administratorOnly(em, a.actor.id, LockMode.PESSIMISTIC_READ)
    if (!(await em.find(OfficeAssignment, { officeId: a.officeId, userId, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true, fields: ['id'] })).length) throw refuse('BAD_INPUT') // only a person who holds the office
    if (await em.count(MailboxClientGrant, { mailboxId: a.id, userId, activeMarker: 1 })) throw refuse('UNCHANGED')
    em.create(MailboxClientGrant, { mailboxId: a.id, userId, activeMarker: 1, grantedBy: a.actor.id })
    await addNotices(em, [userId], { kind: 'mail.client.granted', officeId: office.id, officeName: office.name, recordType: 'mailbox', recordId: a.id }, { email: false })
    return { result: undefined, entry: { action: 'mailbox.client.granted', recordType: 'mailbox', recordId: a.id, officeId: a.officeId, body: a.body, changes: { grantee: { from: null, to: userId } } } }
  })
}

// Withdraws the leave. The Administrator gets the task to change the password.
export async function withdrawClientAccess(idValue: unknown, userValue: unknown): Promise<void> {
  const a = await ofMailbox(idValue)
  await requireSession(true)
  const userId = uuid(userValue)
  await mutate(a, async (em) => {
    await administratorOnly(em, a.actor.id, LockMode.PESSIMISTIC_READ)
    const live = await em.find(MailboxClientGrant, { mailboxId: a.id, userId, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!live.length) throw refuse('NOT_FOUND')
    return { result: undefined, entry: await endGrants(em, live, 'withdrawn', a.actor.id) }
  }, true)
}

// Lets the person see the login one more time: clears the mark that the first reveal set. The grant stays as it is. Audited; the Administrators are not told (the next reveal tells them).
export async function allowAnotherView(idValue: unknown, userValue: unknown): Promise<void> {
  const a = await ofMailbox(idValue)
  await requireSession(true)
  const userId = uuid(userValue)
  await mutate(a, async (em) => {
    await administratorOnly(em, a.actor.id, LockMode.PESSIMISTIC_READ)
    const live = await em.findOne(MailboxClientGrant, { mailboxId: a.id, userId, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!live) throw refuse('NOT_FOUND')
    if (!live.revealedAt) throw refuse('UNCHANGED') // not yet shown: nothing to allow
    live.revealedAt = null
    return { result: undefined, entry: { action: 'mailbox.client.reallowed', recordType: 'mailbox', recordId: a.id, officeId: a.officeId, body: a.body, changes: { grantee: { from: userId, to: userId } } } }
  })
}

// The live grant of this person for this mailbox, read where it counts (a seat in the owner office, an office that is not archived), or null: the same answer for no grant, an ended one,
// another mailbox's and another person's. Shows no password; the confirm page and the link on the mailbox page use it. With `lock` the grant row is locked for writing, so a reveal and a withdrawal go one after the other.
async function liveFor(em: EntityManager, userId: string, mailboxId: string, lock?: typeof lockRead) {
  const mailbox = await em.findOne(Mailbox, { id: mailboxId }, { fields: ['id', 'officeId', 'address'] })
  if (!mailbox) return null
  const holds = (await holdings(em, userId, lock?.lockMode)).some((h) => h.officeId === mailbox.officeId && h.open)
  const office = await em.findOne(Office, { id: mailbox.officeId }, { fields: ['name', 'archivedAt'] })
  if (!holds || !office || office.archivedAt) return null
  const grant = await em.findOne(MailboxClientGrant, { mailboxId, userId, activeMarker: 1 }, lock ? { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } : { refresh: true })
  return grant ? { mailbox, grant, officeName: office.name } : null
}
// What the confirm page may say: the address, the office and whether the login has been shown already, or null without a live grant.
export async function clientAccessOf(idValue: unknown): Promise<{ address: string; office: string; shown: boolean } | null> {
  const person = await requireSession()
  const found = await liveFor(await entityManager(), person.id, uuid(idValue)).catch(() => null)
  return found && { address: found.mailbox.address, office: found.officeName, shown: !!found.grant.revealedAt }
}

export type ClientSettings = { address: string; imapHost: string; imapPort: number; imapSecurity: string; smtpHost: string; smtpPort: number; smtpSecurity: string; username: string; password: string }
const security = (port: number) => (port === 587 ? 'STARTTLS' : 'SSL/TLS') // 993 and 465 are secure from the first byte; 587 upgrades

// The one place the password is opened for a person: needs a live grant for this mailbox, for this person, a seat in the owner office now and a sign-in in the last 15 minutes. The caller
// must send the answer with no-store and never keep it. Writes the history entry and the Administrators' notices in the same transaction: if they fail nothing is shown.
export async function revealClientSettings(idValue: unknown): Promise<ClientSettings> {
  const person = await requireSession(true)
  const mailboxId = uuid(idValue)
  return retrying(() => audited(personActor(person, null, null), async (em) => {
    const row = await em.findOne(Mailbox, { id: mailboxId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) // the first statement: with the mailbox's other changes, one after the other
    const found = row && (await liveFor(em, person.id, mailboxId, lockRead))
    if (!row || !found) throw refuse('NOT_FOUND')
    if (found.grant.revealedAt) throw refuse('ALREADY_SHOWN') // shown once: the Administrator must allow another view (allowAnotherView)
    let password: string
    try { password = unseal(`mailboxes:${row.id}:credential`, row.credential) } catch { throw refuse('UNREADABLE') } // the keys changed: the password must be entered again
    found.grant.revealedAt = new Date() // in this transaction: if the history or the notices fail, nothing was shown and nothing is marked
    const admins = (await em.find(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, capacity: 'holder', activeMarker: 1 }, { fields: ['userId'] })).map((x) => x.userId)
    await addNotices(em, admins, { kind: 'mail.client.revealed', officeId: row.officeId, officeName: found.officeName, recordType: 'mailbox', recordId: row.id }, { email: false })
    return {
      result: { address: row.address, imapHost: row.imapHost, imapPort: row.imapPort, imapSecurity: security(row.imapPort), smtpHost: row.smtpHost, smtpPort: row.smtpPort, smtpSecurity: security(row.smtpPort), username: row.username, password },
      entry: { action: 'mailbox.client.revealed', recordType: 'mailbox', recordId: row.id, officeId: row.officeId },
    }
  }))
}
