import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { randomUUID } from 'node:crypto'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { seal, unseal } from '../../platform/credentials'
import { verifyImap } from '../../platform/imap'
import { verifySmtp } from '../../platform/mail'
import { audited, type Entry } from '../audit/service'
import { bodyOfOffice } from '../offices/bodies'
import { Office } from '../offices/entities'
import { forbidden, heldHere, holdings, requireForRecord, requireSession } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { Mailbox, MailAttachment, MailboxFolder, MailboxGrant, MailDraft, MailDraftRevision, MailOutbox, MailboxMessage, MailboxThread } from './entities'
import { addressOf, hostOf, imapPortOf, passwordOf, refuse, smtpPortOf, usernameOf, uuid } from './schemas'
import type { Officer } from '../members/shared'

// The connection of an office's mailbox (docs/research/plan-mailboxes.md, step 1). Everything needs mailbox.connect in the BODY of the office, checked first and again inside the
// transaction after the office's row is locked (a person replaced a moment ago is refused). The right gives no way to read mail: nothing here fetches, shows or returns a password.
//  - The password is sealed (platform/seal.ts) to "mailboxes:<id>:credential" before it is stored. Views say only that one is saved.
//  - The history entry has the mailbox's id and the names of what changed. Never the address, the user name, the host or the password.
//  - A mailbox of another body, or of an office that does not exist, is NOT_FOUND to a person who holds the right somewhere.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ARCHIVED, EXISTS (the office already has that address), TOO_MANY, CHANGED.
export const PER_OFFICE_MAX = 5
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const where = (id: string) => `mailboxes:${id}:credential`

export type MailboxView = { id: string; officeId: string; address: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; username: string; status: string; passwordSaved: true; updatedAt: string }
const view = (m: Mailbox): MailboxView => ({ id: m.id, officeId: m.officeId, address: m.address, imapHost: m.imapHost, imapPort: m.imapPort, smtpHost: m.smtpHost, smtpPort: m.smtpPort, username: m.username, status: m.status, passwordSaved: true, updatedAt: m.updatedAt.toISOString() })

async function ofOffice(officeIdValue: unknown): Promise<{ actor: Officer; officeId: string; body: Body }> {
  await requireSession()
  const officeId = uuid(officeIdValue)
  const scope = await bodyOfOffice(await entityManager(), officeId)
  const actor = await requireForRecord('mailbox.connect', scope && isBody(scope) ? scope : 'any')
  if (!actor.id) throw forbidden()
  if (!scope || !isBody(scope)) throw refuse('NOT_FOUND') // the Administrator's own office keeps no mailbox here
  return { actor: actor as Officer, officeId, body: scope }
}
async function ofMailbox(idValue: unknown): Promise<{ actor: Officer; officeId: string; body: Body; id: string }> {
  await requireSession()
  const id = uuid(idValue)
  const found = await (await entityManager()).findOne(Mailbox, { id }, { fields: ['id', 'officeId'] })
  if (!found) { await requireForRecord('mailbox.connect', 'any'); throw refuse('NOT_FOUND') }
  return { ...(await ofOffice(found.officeId)), id }
}

// `archivedOk`: pausing and removing stay possible for an archived office (a mailbox must be able to be switched off); connecting and changing a password are not.
async function mutate<T>(a: { actor: Officer; officeId: string; body: Body }, work: (em: EntityManager, office: Office) => Promise<{ result: T; entry: Entry }>, archivedOk = false): Promise<T> {
  try {
    return await retrying(() => audited(a.actor, async (em) => {
      const office = await em.findOne(Office, { id: a.officeId }, lockWrite) // the first statement: changes of one office's mailboxes go one after the other
      if (!office) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, a.actor.id, LockMode.PESSIMISTIC_READ), a.body)).has('mailbox.connect')) throw forbidden()
      if (office.archivedAt && !archivedOk) throw refuse('ARCHIVED')
      return work(em, office)
    }))
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED')
    throw error
  }
}

// The mailboxes of an office, without any password or credential.
export async function listMailboxes(officeIdValue: unknown): Promise<MailboxView[]> {
  const { officeId } = await ofOffice(officeIdValue)
  return (await (await entityManager()).find(Mailbox, { officeId }, { orderBy: { address: 'asc' } })).map(view)
}

// Connects a mailbox to an office. The password is sealed before it is stored; nothing is tested until someone asks.
export async function connectMailbox(officeIdValue: unknown, input: Record<string, unknown>): Promise<{ id: string }> {
  const a = await ofOffice(officeIdValue)
  const fields = { address: addressOf(input.address), imapHost: hostOf(input.imapHost), imapPort: imapPortOf(input.imapPort), smtpHost: hostOf(input.smtpHost), smtpPort: smtpPortOf(input.smtpPort), username: usernameOf(input.username) }
  const password = passwordOf(input.password)
  return mutate(a, async (em) => {
    if ((await em.count(Mailbox, { officeId: a.officeId })) >= PER_OFFICE_MAX) throw refuse('TOO_MANY')
    if (await em.count(Mailbox, { officeId: a.officeId, address: fields.address })) throw refuse('EXISTS')
    const id = randomUUID()
    em.create(Mailbox, { id, officeId: a.officeId, ...fields, authType: 'password', credential: seal(where(id), password), status: 'active', createdBy: a.actor.id })
    return { result: { id }, entry: { action: 'mailbox.connected', recordType: 'mailbox', recordId: id, officeId: a.officeId, body: a.body } }
  })
}

// The only way a saved password changes. The old one is never shown, so the form always asks for the new one.
export async function replaceMailboxPassword(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const a = await ofMailbox(idValue)
  const password = passwordOf(input.password)
  await mutate(a, async (em) => {
    const mailbox = await em.findOne(Mailbox, { id: a.id, officeId: a.officeId }, lockWrite)
    if (!mailbox) throw refuse('NOT_FOUND')
    mailbox.credential = seal(where(mailbox.id), password)
    mailbox.updatedAt = new Date()
    return { result: undefined, entry: { action: 'mailbox.password.replaced', recordType: 'mailbox', recordId: mailbox.id, officeId: a.officeId, body: a.body } }
  })
}

// Paused: nothing fetches or sends for it (the jobs of later steps look at the status after the lock). Starting again is the same call.
export async function setMailboxPaused(idValue: unknown, paused: boolean): Promise<void> {
  const a = await ofMailbox(idValue)
  await mutate(a, async (em) => {
    const mailbox = await em.findOne(Mailbox, { id: a.id, officeId: a.officeId }, lockWrite)
    if (!mailbox) throw refuse('NOT_FOUND')
    const status = paused ? 'paused' : 'active'
    if (mailbox.status === status) throw refuse('UNCHANGED')
    const before = mailbox.status
    mailbox.status = status
    mailbox.updatedAt = new Date()
    return { result: undefined, entry: { action: paused ? 'mailbox.paused' : 'mailbox.resumed', recordType: 'mailbox', recordId: mailbox.id, officeId: a.officeId, body: a.body, changes: { status: { from: before, to: status } } } }
  }, true)
}

// Removes the connection, its sealed password, the grants, the headers and previews fetched from it, and its drafts with their outbox, revisions and attachments (the mail itself stays on the mail server).
export async function removeMailbox(idValue: unknown): Promise<void> {
  const a = await ofMailbox(idValue)
  await mutate(a, async (em) => {
    const mailbox = await em.findOne(Mailbox, { id: a.id, officeId: a.officeId }, lockWrite)
    if (!mailbox) throw refuse('NOT_FOUND')
    await em.nativeDelete(MailboxGrant, { mailboxId: mailbox.id }) // what was shared goes with the connection
    await em.nativeDelete(MailboxMessage, { mailboxId: mailbox.id }); await em.nativeDelete(MailboxThread, { mailboxId: mailbox.id }); await em.nativeDelete(MailboxFolder, { mailboxId: mailbox.id }) // and the copy of its mail kept here: the mail itself stays on the server
    // Drafts, what was approved to send, their copies and the attached files go with it, in the same transaction (the bytes of files go with the next sweep of the file store).
    const drafts = (await em.find(MailDraft, { mailboxId: mailbox.id }, { fields: ['id'] })).map((x) => x.id)
    for (let i = 0; i < drafts.length; i += 500) await em.nativeDelete(MailDraftRevision, { draftId: { $in: drafts.slice(i, i + 500) } })
    await em.nativeDelete(MailOutbox, { mailboxId: mailbox.id }); await em.nativeDelete(MailAttachment, { mailboxId: mailbox.id }); await em.nativeDelete(MailDraft, { mailboxId: mailbox.id })
    em.remove(mailbox)
    return { result: undefined, entry: { action: 'mailbox.removed', recordType: 'mailbox', recordId: mailbox.id, officeId: a.officeId, body: a.body } }
  }, true)
}

// "Test connection": the sending side's login (nothing sent) and the receiving side's login (nothing read). Says, for each side, only ok, or one fixed code of
// platform/net-check.ts: CONNECT_FAILED, TLS_FAILED, LOGIN_FAILED, HOST_PRIVATE or FAILED. The password is opened here and goes nowhere else. It changes nothing, so it writes no history.
// At most one test of a mailbox in TEST_WAIT_MS, for everybody: one conditional UPDATE claims the slot (it locks the row, so of two at once exactly one wins), kept in the database, never in memory.
// WAIT is the answer to the other. shortcut: no wait per person across mailboxes; that needs a table of its own, and the person needs mailbox.connect and a click for each.
export const TEST_WAIT_MS = 30_000
export async function testMailbox(idValue: unknown): Promise<{ smtp: 'ok' | string; imap: 'ok' | string }> {
  const a = await ofMailbox(idValue)
  const mailbox = await (await entityManager()).findOne(Mailbox, { id: a.id, officeId: a.officeId }, { refresh: true })
  if (!mailbox) throw refuse('NOT_FOUND')
  const now = Date.now()
  const claimed = await (await entityManager()).nativeUpdate(Mailbox, { id: mailbox.id, $or: [{ lastTestedAt: null }, { lastTestedAt: { $lt: new Date(now - TEST_WAIT_MS) } }] }, { lastTestedAt: new Date(now) })
  if (!claimed) throw refuse('WAIT')
  let password: string
  try { password = unseal(where(mailbox.id), mailbox.credential) } catch { return { smtp: 'UNREADABLE', imap: 'UNREADABLE' } } // the keys changed: the password must be entered again
  const side = (check: Promise<void>) => check.then(() => 'ok', (error) => (error as { code?: string }).code ?? 'FAILED')
  const [smtp, imap] = await Promise.all([
    side(verifySmtp({ host: mailbox.smtpHost, port: mailbox.smtpPort, user: mailbox.username, password })),
    side(verifyImap({ host: mailbox.imapHost, port: mailbox.imapPort, user: mailbox.username, password })),
  ])
  return { smtp, imap }
}
