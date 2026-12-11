import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { randomUUID } from 'node:crypto'
import { unseal } from '../../platform/credentials'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import { withImap } from '../../platform/imap'
import type { Handlers } from '../../platform/jobs'
import { audited, type Actor, type Entry } from '../audit/service'
import { addNotices } from '../notices/service'
import { Office, OfficeAssignment } from '../offices/entities'
import { forbidden } from '../offices/guard'
import { levelFor, requireMailbox, type Access } from './access'
import { Mailbox, MailboxFolder, MailboxMessage, MailboxThread } from './entities'
import { lookup, matchOf, MAX_DELETE_TRIES, removalFor, trashOf, type Removal } from './delete-plan'
import { MANAGE, READ, SEND } from './levels'
import { clean, idHash } from './parse'
import { refuse, uuid } from './schemas'

// Deleting mail (owner's rule on #86). Akrogon downloads mail and never deletes it on the server by itself: sync is read-only, and retention only removes Akrogon's own copies.
// The server changes only when a person in Akrogon asks to delete a message or a whole conversation, and then:
//  1. In one transaction with its history entry (ids and a count, never a subject or text), after the mailbox row is locked, the messages are hidden at once: `deletedAt` and
//     `deleteState` = pending. The row stays: its Message-ID hash is what stops a later read of the server from bringing the message back (ingestBatch keeps a known hash).
//  2. The job `mailbox.delete` (a run takes a few messages at one connection) carries it to the server: the one UID, found by the folder's UIDVALIDITY, its Message-ID compared,
//     moved to the Trash folder, or with no Trash flagged \Deleted and expunged by UID only (delete-plan.ts says how, and refuses a server that would need a plain EXPUNGE).
//  3. A failure that may pass (server down) is tried again by the tick every 10 minutes, MAX_DELETE_TRIES times; then `failed` with a code, the message stays hidden, the screen
//     says so, the owner office's holders and the person who deleted it are told, and a sender may ask again (retryDeletes).
// Who: level 3 (mailbox.send), the Secretary's level, because it changes the mail server and cannot be undone from Akrogon. A private conversation is level 4 only, as to read it.
// shortcut: a message deleted here is not deleted from other folders or from Trash by Akrogon (INBOX only, like reading); later: a folder list with the screens that need it.
export const BATCH = 25, DEADLINE_MS = 15_000, REQUEUE_MINUTES = 10
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const mailActor: Actor = { kind: 'schedule', id: null, name: 'Mail deleting', officeId: null, officeName: null }

async function change<T>(a: Access, work: (em: EntityManager, c: { level: number; mailbox: Mailbox }) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try {
    return await retrying(() => audited(a.actor, async (em) => {
      const mailbox = await em.findOne(Mailbox, { id: a.mailbox.id }, lockWrite) // the first statement
      if (!mailbox) throw refuse('NOT_FOUND')
      const { level } = await levelFor(em, a.actor.id, a.mailbox, LockMode.PESSIMISTIC_READ)
      if (level < READ) throw refuse('NOT_FOUND')
      if (level < SEND) throw forbidden()
      if (await em.count(Office, { id: mailbox.officeId, archivedAt: { $ne: null } })) throw refuse('ARCHIVED')
      return work(em, { level, mailbox })
    }))
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED')
    throw error
  }
}
const entry = (c: { mailbox: Mailbox }, a: Access, action: string, recordType: string, recordId: string, changes?: Entry['changes']): Entry => ({ action, recordType, recordId, officeId: c.mailbox.officeId, body: a.mailbox.body, ...(changes ? { changes } : {}) })
const queue = (em: EntityManager, mailboxId: string) => enqueue(em, { kind: 'mailbox.delete', key: `mailbox.delete:${mailboxId}:${randomUUID()}`, payload: { mailboxId } })
// The conversation as it is shown: its count of messages that are not deleted (a conversation with none is not listed).
const shown = async (em: EntityManager, threadIds: string[]) => { for (const id of threadIds) await em.nativeUpdate(MailboxThread, { id }, { messageCount: await em.count(MailboxMessage, { threadId: id, deletedAt: null }) }) }
const hide = (em: EntityManager, where: object, by: string) => em.nativeUpdate(MailboxMessage, { ...where, deletedAt: null }, { deletedAt: new Date(), deleteState: 'pending', deleteTries: 0, deleteError: null, deleteBy: by })

export async function deleteMessage(mailboxId: unknown, messageId: unknown): Promise<void> {
  const a = await requireMailbox(mailboxId, SEND)
  const id = uuid(messageId)
  await change(a, async (em, c) => {
    const message = await em.findOne(MailboxMessage, { id, mailboxId: c.mailbox.id, deletedAt: null }, lockWrite)
    if (!message || (c.level < MANAGE && !(await em.count(MailboxThread, { id: message.threadId, visibility: 'shared' })))) throw refuse('NOT_FOUND')
    await hide(em, { id }, a.actor.id)
    await shown(em, [message.threadId])
    await queue(em, c.mailbox.id)
    return { result: undefined, entry: entry(c, a, 'mail.message.deleted', 'mailbox_message', id) }
  })
}

// Deletes every message of a conversation the same way; needs the send level.
export async function deleteThread(mailboxId: unknown, threadId: unknown): Promise<void> {
  const a = await requireMailbox(mailboxId, SEND)
  const id = uuid(threadId)
  await change(a, async (em, c) => {
    const thread = await em.findOne(MailboxThread, { id, mailboxId: c.mailbox.id, ...(c.level >= MANAGE ? {} : { visibility: 'shared' }) }, lockWrite)
    if (!thread) throw refuse('NOT_FOUND')
    const count = await hide(em, { threadId: id, mailboxId: c.mailbox.id }, a.actor.id)
    if (!count) throw refuse('NOT_FOUND')
    await shown(em, [id])
    await queue(em, c.mailbox.id)
    return { result: undefined, entry: entry(c, a, 'mail.thread.deleted', 'mailbox_thread', id, { messages: { from: null, to: count } }) }
  })
}

// What is still to be done on the server, and what was given up: counts only. Any reader of the mailbox sees it.
export async function deletionState(mailboxId: unknown): Promise<{ pending: number; failed: number }> {
  const a = await requireMailbox(mailboxId, READ)
  const em = await entityManager()
  const [pending, failed] = await Promise.all(['pending', 'failed'].map((deleteState) => em.count(MailboxMessage, { mailboxId: a.mailbox.id, deleteState })))
  return { pending: pending!, failed: failed! }
}

// "Try again" for the ones given up.
export async function retryDeletes(mailboxId: unknown): Promise<void> {
  const a = await requireMailbox(mailboxId, SEND)
  await change(a, async (em, c) => {
    const count = await em.nativeUpdate(MailboxMessage, { mailboxId: c.mailbox.id, deleteState: 'failed' }, { deleteState: 'pending', deleteTries: 0, deleteError: null })
    if (!count) throw refuse('CHANGED')
    await queue(em, c.mailbox.id)
    return { result: undefined, entry: entry(c, a, 'mail.delete.retried', 'mailbox', c.mailbox.id, { messages: { from: null, to: count } }) }
  })
}

type Outcome = { id: string; result: 'done' | 'gone' | 'refused' | 'other' | 'later' | 'retry'; code?: string }
const KNOWN = ['CONNECT_FAILED', 'TLS_FAILED', 'LOGIN_FAILED', 'HOST_PRIVATE', 'DNS_FAILED', 'FAILED', 'SEAL_BAD']

// The job: one short run for one mailbox. Reads nothing but the one UID's Message-ID; deletes nothing but the one UID.
export async function removeFromServer(mailboxId: string): Promise<void> {
  const em = await entityManager()
  const mailbox = await em.findOne(Mailbox, { id: mailboxId }, { refresh: true })
  if (!mailbox || mailbox.status !== 'active' || (await em.count(Office, { id: mailbox.officeId, archivedAt: { $ne: null } }))) return // it waits: the tick asks again
  const rows = await em.find(MailboxMessage, { mailboxId, deleteState: 'pending', uid: { $ne: null } }, { orderBy: { deletedAt: 'asc', id: 'asc' }, limit: BATCH, refresh: true })
  if (!rows.length) return
  const folder = await em.findOne(MailboxFolder, { id: rows[0]!.folderId, mailboxId }, { refresh: true })
  if (!folder) return
  const outcomes: Outcome[] = []
  let failure: string | null = null
  const deadline = Date.now() + DEADLINE_MS
  try {
    const password = unseal(`mailboxes:${mailbox.id}:credential`, mailbox.credential)
    await withImap({ host: mailbox.imapHost, port: mailbox.imapPort, user: mailbox.username, password }, async (client) => {
      const lock = await client.getMailboxLock(folder.path)
      try {
        const validity = Number(client.mailbox ? client.mailbox.uidValidity : 0)
        let plan: Removal | null = null
        for (const row of rows.filter((r) => r.folderId === folder.id)) {
          if (Date.now() > deadline) break
          const uid = Number(row.uid)
          const looked = await lookup(() => client.fetchOne(String(uid), { uid: true, envelope: true }, { uid: true }))
          if (looked.kind === 'failed') { outcomes.push({ id: row.id, result: 'retry', code: 'FAILED' }); break } // not known to be gone: it stays pending, and the connection is not trusted for the rest
          const found = looked.kind === 'found' ? looked.value : null
          const hash = found && found.envelope ? idHash(clean(found.envelope.messageId, 998) || `no-id:${uid}`) : null
          const match = matchOf({ uidValidity: folder.uidValidity ?? null, uid, idHash: row.messageIdHash }, { uidValidity: validity, found: found ? { idHash: hash ?? '' } : null })
          if (match !== 'same') { outcomes.push({ id: row.id, result: match === 'gone' ? 'gone' : match === 'other' ? 'other' : 'later' }); continue }
          plan ??= removalFor(trashOf(await client.list()), client.capabilities)
          if (plan.kind === 'refuse') { outcomes.push({ id: row.id, result: 'refused', code: plan.code }); continue }
          const worked = plan.kind === 'move' ? await client.messageMove(String(uid), plan.to, { uid: true }) : await client.messageDelete(String(uid), { uid: true })
          outcomes.push(worked ? { id: row.id, result: 'done' } : { id: row.id, result: 'retry', code: 'FAILED' })
        }
      } finally { lock.release() }
    })
  } catch (error) {
    const { code } = (error ?? {}) as { code?: string }
    if (!KNOWN.includes(code ?? '')) throw error
    failure = code!
  }
  const left = rows.filter((r) => !outcomes.some((o) => o.id === r.id)).map((r) => r.id)
  for (const id of left) outcomes.push({ id, result: 'retry', code: failure ?? undefined })
  const gaveUp: string[] = []
  await em.transactional(async (tx) => {
    for (const o of outcomes) {
      if (o.result === 'later') continue // the folder was rebuilt: the next read finds the message again, with its new UID
      if (o.result === 'done' || o.result === 'gone') await tx.nativeUpdate(MailboxMessage, { id: o.id, deleteState: 'pending' }, { deleteState: 'done', deleteError: null })
      else if (o.result === 'other' || o.result === 'refused') { await tx.nativeUpdate(MailboxMessage, { id: o.id, deleteState: 'pending' }, { deleteState: 'failed', deleteError: o.result === 'other' ? 'UID_CHANGED' : o.code ?? 'FAILED' }); gaveUp.push(o.id) }
      else {
        const row = rows.find((r) => r.id === o.id)!
        const tries = row.deleteTries + 1
        if (tries >= MAX_DELETE_TRIES) { await tx.nativeUpdate(MailboxMessage, { id: o.id, deleteState: 'pending' }, { deleteState: 'failed', deleteTries: tries, deleteError: (o.code ?? 'FAILED').slice(0, 32) }); gaveUp.push(o.id) }
        else await tx.nativeUpdate(MailboxMessage, { id: o.id, deleteState: 'pending' }, { deleteTries: tries, deleteError: (o.code ?? 'FAILED').slice(0, 32) })
      }
    }
  })
  if (gaveUp.length) await tellFailed(mailbox, rows.filter((r) => gaveUp.includes(r.id)))
  const more = await em.count(MailboxMessage, { mailboxId, deleteState: 'pending', uid: { $ne: null } })
  if (more && outcomes.some((o) => o.result === 'done' || o.result === 'gone') && !failure) await em.transactional((tx) => queue(tx, mailboxId)) // the rest of a long conversation
}

// One notice for the run, with one history entry: the people told are the holders of the owner office and those who deleted the messages. The office's name, nothing of the mail.
async function tellFailed(mailbox: Mailbox, rows: MailboxMessage[]): Promise<void> {
  await audited(mailActor, async (tx) => {
    const holders = (await tx.find(OfficeAssignment, { officeId: mailbox.officeId, activeMarker: 1 }, { fields: ['userId'] })).map((h) => h.userId)
    const office = await tx.findOne(Office, { id: mailbox.officeId }, { fields: ['name'] })
    await addNotices(tx, [...new Set([...holders, ...rows.flatMap((r) => (r.deleteBy ? [r.deleteBy] : []))])], { kind: 'mail.deletefailed', officeId: mailbox.officeId, officeName: office?.name ?? '', recordType: 'mailbox', recordId: mailbox.id })
    return { result: undefined, entry: { action: 'mail.delete.failed', recordType: 'mailbox', recordId: mailbox.id, officeId: mailbox.officeId, changes: { messages: { from: null, to: rows.length } } } }
  })
}

export const deleteHandlers: Handlers = {
  'mailbox.delete': { repeatable: true, run: async (job) => { await removeFromServer(String(job.payload.mailboxId)) } },
}

// Called by the tick: a mailbox with deletions still pending (the server was down, or the mailbox was paused) is asked again, one job each in every 10 minutes.
export async function enqueueDeletes(now = new Date()): Promise<void> {
  const em = await entityManager()
  const ids = (await em.find(MailboxMessage, { deleteState: 'pending', uid: { $ne: null } }, { fields: ['mailboxId'], limit: 500 })).map((m) => m.mailboxId)
  for (const id of new Set(ids)) await em.transactional((tx) => enqueue(tx, { kind: 'mailbox.delete', key: `mailbox.delete:${id}:tick:${Math.floor(now.getTime() / (REQUEUE_MINUTES * 60_000))}`, payload: { mailboxId: id } }))
}
