import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { createHash, randomUUID } from 'node:crypto'
import { put, unlink } from '../../platform/filestore'
import { seal, unseal } from '../../platform/credentials'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import { audited, type Entry } from '../audit/service'
import { Office } from '../offices/entities'
import { forbidden, requireSession } from '../offices/guard'
import { levelFor, requireMailbox, type Access } from './access'
import { checkFile, MAX_TOTAL, type Attached } from './attachment-rules'
import { cautions, contentOf, hashOf, noteOf, type Content } from './draft-content'
import { contentDiff, type FieldDiff } from './draft-diff'
import { Mailbox, MailAttachment, MailboxMessage, MailboxThread, MailDraft, MailDraftRevision, MailOutbox } from './entities'
import { DRAFT, MANAGE, SEND } from './levels'
import { STALE_MS } from './send'
import { newestSeq } from './thread-seq'
import { refuse, uuid } from './schemas'

// Drafts of outgoing mail and their approval (docs/research/plan-mailboxes.md, steps 5 and 6; the design is docs/research/mailbox-approval-design.md, section 2).
//  - A person with level 2 (mailbox.draft) writes drafts for their office and submits them; a person with level 3 (mailbox.send) approves, returns or withdraws, and may edit a
//    submitted draft before approving it. The Secretary's own draft needs no approval: submitting it queues it at once (the owner's decision on #86).
//  - Approval is of exactly one revision and its hash. The mail goes out only through the job `mailbox.send` (send.ts), never from a request, no sooner than 15 seconds after
//    approval, and it can be withdrawn (Undo) until the job has claimed it.
//  - Every change is one transaction with its history entry, after the mailbox row is locked (first statement); the person's level is read again under that lock, and a change
//    names the revision it saw (CHANGED if someone else got there first). The history has ids, states and counts only: never an address, a subject or any text.
// Errors have a `code`: FORBIDDEN, NOT_FOUND (also for a mailbox or thread the person may not see), BAD_INPUT, ARCHIVED, CHANGED (revision or state moved on), TOO_LATE (already being sent), NEW_MESSAGE (a message has come into the conversation that the approver has not read), UNCHANGED.
export const UNDO_SECONDS = 15, LEASE_MS = 5 * 60_000
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const where = (id: string, column: 'content' | 'note') => `mail_drafts:${id}:${column}`
const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1)
const EDITABLE = ['editing', 'returned'] as const

type Ctx = { a: Access; level: number; actingOffice: string; mailbox: Mailbox }
async function mutate<T>(a: Access, minimum: number, work: (em: EntityManager, c: Ctx) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try {
    return await retrying(() => audited(a.actor, async (em) => {
      const mailbox = await em.findOne(Mailbox, { id: a.mailbox.id }, lockWrite) // the first statement
      if (!mailbox) throw refuse('NOT_FOUND')
      const { level, officeId } = await levelFor(em, a.actor.id, a.mailbox, LockMode.PESSIMISTIC_READ)
      if (level < 1) throw refuse('NOT_FOUND')
      if (level < minimum) throw forbidden()
      return work(em, { a, level, actingOffice: officeId, mailbox })
    }))
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED')
    throw error
  }
}
async function ofDraft(idValue: unknown, minimum: number): Promise<{ a: Access; id: string }> {
  await requireSession()
  const id = uuid(idValue)
  const found = await (await entityManager()).findOne(MailDraft, { id }, { fields: ['id', 'mailboxId'] })
  if (!found) throw refuse('NOT_FOUND')
  return { a: await requireMailbox(found.mailboxId, minimum), id }
}
const entry = (c: Ctx, draft: MailDraft, action: string, changes?: Entry['changes']): Entry => ({ action, recordType: 'mail_draft', recordId: draft.id, officeId: c.mailbox.officeId, body: c.a.mailbox.body, ...(changes ? { changes } : {}) })
const revisionOf = (value: unknown) => { const n = Number(value); if (!Number.isInteger(n) || n < 1) throw refuse('BAD_INPUT'); return n }
async function load(em: EntityManager, c: Ctx, id: string): Promise<MailDraft> {
  const draft = await em.findOne(MailDraft, { id, mailboxId: c.mailbox.id }, lockWrite)
  if (!draft) throw refuse('NOT_FOUND')
  if (draft.threadId && c.level < MANAGE && !(await em.count(MailboxThread, { id: draft.threadId, visibility: 'shared' }))) throw refuse('NOT_FOUND') // a thread made private takes its drafts out of sight
  if (c.level < SEND && draft.authorOfficeId !== c.actingOffice) throw refuse('NOT_FOUND') // an office's drafts are its own
  return draft
}
// The editing lease: one editor at a time. `held` is true while another person's lease has not run out (EDITING then); `take` gives the lease to the caller for LEASE_MS, and every save
// renews it, so a person who stops leaves it to run out in at most five minutes. Read under the mailbox lock, like the rest, so of two at once one wins.
const held = (draft: MailDraft, c: Ctx) => !!draft.editorUserId && draft.editorUserId !== c.a.actor.id && !!draft.leaseUntil && draft.leaseUntil.getTime() > Date.now()
function take(draft: MailDraft, c: Ctx) {
  if (held(draft, c)) throw refuse('EDITING')
  draft.editorUserId = c.a.actor.id; draft.editorOfficeId = c.actingOffice; draft.leaseUntil = new Date(Date.now() + LEASE_MS)
}
const open = async (em: EntityManager, c: Ctx) => { if (await em.count(Office, { id: c.mailbox.officeId, archivedAt: { $ne: null } })) throw refuse('ARCHIVED') }
// A copy of what the draft says now, with who did what: when it is submitted, edited by someone else than its author, returned and approved.
async function snapshot(em: EntityManager, c: Ctx, draft: MailDraft, event: 'submitted' | 'edited' | 'returned' | 'approved'): Promise<void> {
  const id = randomUUID()
  em.create(MailDraftRevision, { id, draftId: draft.id, revision: draft.revision, event, byUserId: c.a.actor.id, byOfficeId: c.actingOffice, content: seal(`mail_draft_revisions:${id}:content`, unseal(where(draft.id, 'content'), draft.content)) })
}
const read = (draft: MailDraft): Content => { const c = JSON.parse(unseal(where(draft.id, 'content'), draft.content)) as Content; c.files ??= []; return c }

// A conversation with a message newer than the one the draft was started on (or than the last one the person acknowledged) cannot be approved until the person has read it:
// `ack` must be the number of the newest message, as the screen showed it (NEW_MESSAGE otherwise). Returns the number to remember, or null for a new conversation.
async function acknowledged(em: EntityManager, c: Ctx, draft: MailDraft, ack: unknown, since: number | null = draft.baseSeq ?? 0): Promise<number | null> {
  if (!draft.threadId) return null
  const newest = await newestSeq(em, c.mailbox.id, draft.threadId)
  if (newest > (since ?? 0) && Number(ack) !== newest) throw refuse('NEW_MESSAGE')
  return newest
}

// Approval: the one outbox row and the job that sends it, in the caller's transaction. Message-ID and Date are fixed here.
async function queue(em: EntityManager, c: Ctx, draft: MailDraft, approver: string, ack: unknown): Promise<void> {
  const seen = await acknowledged(em, c, draft, ack)
  const now = new Date(), outbox = randomUUID(), notBefore = new Date(now.getTime() + UNDO_SECONDS * 1000)
  em.create(MailOutbox, { id: outbox, draftId: draft.id, mailboxId: c.mailbox.id, status: 'queued', messageId: `<${randomUUID()}@${domainOf(c.mailbox.address)}>`, sentDate: now, notBefore, contentHash: draft.contentHash, approvedBy: approver, ackSeq: seen, attempts: 0, activeMarker: 1 })
  draft.state = 'approved'; draft.approvedBy = approver; draft.approvedRevision = draft.revision; draft.updatedAt = now
  await snapshot(em, c, draft, 'approved')
  await em.flush()
  await enqueue(em, { kind: 'mailbox.send', key: `mailbox.send:${outbox}:0`, payload: { outboxId: outbox }, runAt: notBefore })
}

// Starts a draft, new or as a reply to a conversation the person may see. Needs the draft level.
export async function createDraft(mailboxId: unknown, input: Record<string, unknown>): Promise<{ id: string }> {
  const a = await requireMailbox(mailboxId, DRAFT)
  const threadId = input.thread ? uuid(input.thread) : null
  return mutate(a, DRAFT, async (em, c) => {
    await open(em, c)
    let inReplyTo: string | null = null
    if (threadId) {
      const thread = await em.findOne(MailboxThread, { id: threadId, mailboxId: c.mailbox.id, ...(c.level >= MANAGE ? {} : { visibility: 'shared' }) }, { fields: ['id'] })
      if (!thread) throw refuse('NOT_FOUND')
      inReplyTo = (await em.find(MailboxMessage, { threadId, deletedAt: null, messageId: { $ne: null } }, { orderBy: { sentAt: 'desc', id: 'desc' }, limit: 1, fields: ['messageId'] }))[0]?.messageId ?? null
    }
    const content = contentOf(input, inReplyTo)
    const id = randomUUID()
    const baseSeq = threadId ? await newestSeq(em, c.mailbox.id, threadId) : null
    const draft = em.create(MailDraft, { id, mailboxId: c.mailbox.id, threadId, authorUserId: c.a.actor.id, authorOfficeId: c.actingOffice, state: 'editing', revision: 1, baseSeq, content: seal(where(id, 'content'), JSON.stringify(content)), contentHash: hashOf(c.mailbox.id, content) })
    return { result: { id }, entry: entry(c, draft, 'mail.draft.created') }
  })
}

// "Start editing": takes the lease so that nobody else edits meanwhile (a save does the same). EDITING if another person's lease is still running.
export async function startEditing(idValue: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  await mutate(a, DRAFT, async (em, c) => {
    await open(em, c)
    const draft = await load(em, c, id)
    if (!(EDITABLE as readonly string[]).includes(draft.state) && !(draft.state === 'submitted' && c.level >= SEND)) throw refuse('CHANGED')
    take(draft, c)
    return { result: undefined, entry: entry(c, draft, 'mail.draft.editing') }
  })
}

// "Finish editing": ends the caller's own lease at once, so the next person need not wait. Nothing to do (not an error) if the lease is not theirs or has run out.
export async function finishEditing(idValue: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  await mutate(a, DRAFT, async (em, c) => {
    const draft = await load(em, c, id)
    if (draft.editorUserId === c.a.actor.id) { draft.editorUserId = null; draft.editorOfficeId = null; draft.leaseUntil = null }
    return { result: undefined, entry: entry(c, draft, 'mail.draft.finished') }
  })
}

// Saves new content as the next revision. Refused (CHANGED) if the draft moved on since the person opened it.
export async function saveDraft(idValue: unknown, input: Record<string, unknown>): Promise<{ revision: number }> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const seen = revisionOf(input.revision)
  return mutate(a, DRAFT, async (em, c) => {
    await open(em, c)
    const draft = await load(em, c, id)
    // The author's office edits an unsent draft; a person who may send may also edit a submitted one before approving it.
    const editable = (EDITABLE as readonly string[]).includes(draft.state) || (draft.state === 'submitted' && c.level >= SEND)
    if (!editable || draft.revision !== seen) throw refuse('CHANGED')
    take(draft, c)
    const before = read(draft)
    const content = contentOf(input, before.inReplyTo, before.files) // the attached files stay as they are: they change only through addAttachment and removeAttachment
    draft.content = seal(where(draft.id, 'content'), JSON.stringify(content))
    draft.contentHash = hashOf(c.mailbox.id, content)
    const from = draft.revision
    draft.revision += 1
    if (draft.state === 'returned') draft.state = 'editing'
    draft.updatedAt = new Date()
    if (draft.authorUserId !== c.a.actor.id) await snapshot(em, c, draft, 'edited') // someone else's words: kept, so the author and the approver can see them
    return { result: { revision: draft.revision }, entry: entry(c, draft, 'mail.draft.saved', { revision: { from, to: draft.revision } }) }
  })
}

// Frozen at the revision the person saw. A person who may send, submitting their own draft, sends it without a queue (still with the Undo); anyone else's goes to approval.
// `note` is optional: a few words for the approver (sealed in the draft's note, shown beside the draft while it waits; a note sent back by the approver replaces it).
export async function submitDraft(idValue: unknown, revision: unknown, ack?: unknown, noteValue?: unknown): Promise<{ state: 'submitted' | 'approved' }> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const seen = revisionOf(revision)
  const note = typeof noteValue === 'string' && noteValue.trim() ? noteOf(noteValue) : null
  return mutate<{ state: 'submitted' | 'approved' }>(a, DRAFT, async (em, c) => {
    await open(em, c)
    const draft = await load(em, c, id)
    if (!(EDITABLE as readonly string[]).includes(draft.state) || draft.revision !== seen) throw refuse('CHANGED')
    await snapshot(em, c, draft, 'submitted')
    if (held(draft, c)) throw refuse('EDITING') // someone is in the middle of editing it
    draft.editorUserId = null; draft.editorOfficeId = null; draft.leaseUntil = null
    draft.note = null // an earlier note of the approver's is answered by this submission
    if (c.level >= SEND && draft.authorUserId === c.a.actor.id) {
      await queue(em, c, draft, c.a.actor.id, ack)
      return { result: { state: 'approved' as const }, entry: [entry(c, draft, 'mail.draft.submitted', { state: { from: 'editing', to: 'approved' } }), entry(c, draft, 'mail.draft.approved', { revision: { from: null, to: draft.revision } })] }
    }
    draft.state = 'submitted'; draft.updatedAt = new Date()
    if (note) draft.note = seal(where(draft.id, 'note'), note)
    return { result: { state: 'submitted' as const }, entry: entry(c, draft, 'mail.draft.submitted', { state: { from: 'editing', to: 'submitted' } }) }
  })
}

// The author takes a submitted draft back to edit it.
export async function recallDraft(idValue: unknown, revision: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const seen = revisionOf(revision)
  await mutate(a, DRAFT, async (em, c) => {
    const draft = await load(em, c, id)
    if (draft.state !== 'submitted' || draft.revision !== seen) throw refuse('CHANGED')
    draft.state = 'editing'; draft.updatedAt = new Date()
    return { result: undefined, entry: entry(c, draft, 'mail.draft.recalled') }
  })
}

// An approver sends a submitted draft back to the author, with a note. Needs the send level.
export async function returnDraft(idValue: unknown, revision: unknown, noteValue: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, SEND)
  const seen = revisionOf(revision), note = noteOf(noteValue)
  await mutate(a, SEND, async (em, c) => {
    const draft = await load(em, c, id)
    if (draft.state !== 'submitted' || draft.revision !== seen) throw refuse('CHANGED')
    draft.state = 'returned'; draft.note = seal(where(draft.id, 'note'), note); draft.updatedAt = new Date()
    await snapshot(em, c, draft, 'returned')
    return { result: undefined, entry: entry(c, draft, 'mail.draft.returned') }
  })
}

// Approves exactly the revision the approver saw. Only a person who may send gets here, so an author who could not send never approves their own draft.
export async function approveDraft(idValue: unknown, revision: unknown, ack?: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, SEND)
  const seen = revisionOf(revision)
  await mutate(a, SEND, async (em, c) => {
    await open(em, c)
    const draft = await load(em, c, id)
    if (draft.state !== 'submitted' || draft.revision !== seen) throw refuse('CHANGED')
    await queue(em, c, draft, c.a.actor.id, ack)
    return { result: undefined, entry: entry(c, draft, 'mail.draft.approved', { revision: { from: null, to: draft.revision } }) }
  })
}

// Before approval: the author's office or a sender. After approval (Undo) and while held: a sender, and only until the job has claimed it.
export async function withdrawDraft(idValue: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  await mutate(a, DRAFT, async (em, c) => {
    const draft = await load(em, c, id)
    if ((EDITABLE as readonly string[]).includes(draft.state) || draft.state === 'submitted') { /* the author's office (load) or a sender */ } else if (draft.state === 'approved' || draft.state === 'held') {
      if (c.level < SEND) throw forbidden()
      const stopped = await em.nativeUpdate(MailOutbox, { draftId: draft.id, status: { $in: ['queued', 'held'] }, activeMarker: 1 }, { status: 'withdrawn', activeMarker: null, updatedAt: new Date() })
      if (!stopped) throw refuse('TOO_LATE')
    } else throw refuse('CHANGED')
    const from = draft.state
    draft.state = 'withdrawn'; draft.updatedAt = new Date()
    return { result: undefined, entry: entry(c, draft, 'mail.draft.withdrawn', { state: { from, to: 'withdrawn' } }) }
  })
}

// A held mail (the approver's right was withdrawn, or the mailbox was paused) is released by a sender: the job looks at everything again.
export async function releaseDraft(idValue: unknown, ack?: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, SEND)
  await mutate(a, SEND, async (em, c) => {
    const draft = await load(em, c, id)
    const outbox = await em.findOne(MailOutbox, { draftId: draft.id, status: 'held', activeMarker: 1 }, lockWrite)
    if (draft.state !== 'held' || !outbox) throw refuse('CHANGED')
    const seen = outbox.lastError === 'NEW_MESSAGE' ? await acknowledged(em, c, draft, ack, outbox.ackSeq ?? 0) : outbox.ackSeq ?? null // a newer message must be read first
    await requeue(em, draft, outbox, 'held', seen)
    return { result: undefined, entry: entry(c, draft, 'mail.draft.released') }
  })
}
// "It was delivered" closes an uncertain send; "again" sends the same message (same Message-ID) once more, by a person's decision.
export async function resolveUncertain(idValue: unknown, outcome: unknown): Promise<void> {
  const { a, id } = await ofDraft(idValue, SEND)
  if (outcome !== 'delivered' && outcome !== 'again') throw refuse('BAD_INPUT')
  await mutate(a, SEND, async (em, c) => {
    const draft = await load(em, c, id)
    // A run that died in the middle leaves the outbox `sending`; after a few minutes that is the same as uncertain.
    const outbox = await em.findOne(MailOutbox, { draftId: draft.id, activeMarker: 1, $or: [{ status: 'uncertain' }, { status: 'sending', updatedAt: { $lt: new Date(Date.now() - STALE_MS) } }] }, lockWrite)
    if (!outbox || (draft.state !== 'uncertain' && draft.state !== 'sending')) throw refuse('CHANGED')
    if (outcome === 'delivered') { outbox.status = 'sent'; outbox.activeMarker = null; outbox.updatedAt = new Date(); draft.state = 'sent'; draft.updatedAt = new Date() } else await requeue(em, draft, outbox, outbox.status)
    return { result: undefined, entry: entry(c, draft, outcome === 'delivered' ? 'mail.uncertain.delivered' : 'mail.uncertain.again') }
  })
}
async function requeue(em: EntityManager, draft: MailDraft, outbox: MailOutbox, from: string, ackSeq: number | null = outbox.ackSeq ?? null) {
  const now = new Date(), notBefore = new Date(now.getTime() + UNDO_SECONDS * 1000)
  const moved = await em.nativeUpdate(MailOutbox, { id: outbox.id, status: from, activeMarker: 1 }, { status: 'queued', notBefore, ackSeq, attempts: outbox.attempts + 1, claimToken: null, lastError: null, updatedAt: now })
  if (!moved) throw refuse('CHANGED')
  draft.state = 'approved'; draft.updatedAt = now
  await em.flush()
  await enqueue(em, { kind: 'mailbox.send', key: `mailbox.send:${outbox.id}:${outbox.attempts + 1}`, payload: { outboxId: outbox.id }, runAt: notBefore })
}

export type DraftSummary = { id: string; state: string; revision: number; subject: string; to: string; updatedAt: string; mine: boolean }
export type DraftView = DraftSummary & { lease: { office: string; mine: boolean; until: string } | null; files: { id: string; name: string; size: number }[]; cc: string; body: string; inReplyTo: boolean; threadId: string | null; note: string | null; cautions: string[]; outbox: { status: string; notBefore: string; error: string | null; copied: boolean } | null; changes: FieldDiff[]; history: { event: string; revision: number; at: string }[]; newer: { newest: number; messages: { fromName: string; fromAddress: string; sentAt: string; preview: string | null }[] } | null; mayEdit: boolean; maySend: boolean; own: boolean }
const summary = (d: MailDraft, c: Content | null, me: string): DraftSummary => ({ id: d.id, state: d.state, revision: d.revision, subject: c?.subject ?? '(cannot be read)', to: c?.to.join(', ') ?? '', updatedAt: d.updatedAt.toISOString(), mine: d.authorUserId === me })
const safe = (d: MailDraft): Content | null => { try { return read(d) } catch { return null } } // the keys changed: nothing to show, not an error

// Level 2 sees the drafts of its own office; level 3 and above, all of the mailbox's. A draft of a private thread is seen at level 4 only.
export async function listDrafts(mailboxId: unknown): Promise<DraftSummary[]> {
  const a = await requireMailbox(mailboxId, DRAFT)
  const em = await entityManager()
  const rows = await em.find(MailDraft, { mailboxId: a.mailbox.id, ...(a.level < SEND ? { authorOfficeId: a.actor.officeId } : {}) }, { orderBy: { updatedAt: 'desc', id: 'desc' }, limit: 200, refresh: true })
  const priv = a.level >= MANAGE ? new Set<string>() : new Set((await em.find(MailboxThread, { mailboxId: a.mailbox.id, visibility: 'private' }, { fields: ['id'] })).map((t) => t.id))
  return rows.filter((d) => !d.threadId || !priv.has(d.threadId)).map((d) => summary(d, safe(d), a.actor.id))
}

// One draft for its screen: the content, its history and the mail that arrived in the conversation since.
export async function readDraft(idValue: unknown): Promise<DraftView> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const em = await entityManager()
  const d = await em.findOne(MailDraft, { id, mailboxId: a.mailbox.id }, { refresh: true })
  if (!d || (a.level < SEND && d.authorOfficeId !== a.actor.officeId)) throw refuse('NOT_FOUND')
  if (d.threadId && a.level < MANAGE && !(await em.count(MailboxThread, { id: d.threadId, visibility: 'shared' }))) throw refuse('NOT_FOUND')
  const c = safe(d)
  const outbox = await em.findOne(MailOutbox, { draftId: d.id }, { orderBy: { createdAt: 'desc' }, refresh: true })
  const box = await em.findOne(Mailbox, { id: a.mailbox.id }, { fields: ['address'] })
  const earlier = a.level >= SEND && c ? (await em.find(MailboxMessage, { mailboxId: a.mailbox.id, fromAddress: { $in: [...c.to, ...c.cc] } }, { fields: ['fromAddress'] })).map((m) => m.fromAddress) : []
  // The messages that have come into the conversation since the draft was started (or since the approver last looked, for a held mail): the approver reads them before approving.
  let newer: DraftView['newer'] = null
  if (d.threadId && ['editing', 'returned', 'submitted', 'held'].includes(d.state)) {
    const since = d.state === 'held' && outbox?.lastError === 'NEW_MESSAGE' ? (outbox.ackSeq ?? 0) : (d.baseSeq ?? 0)
    const rows = await em.find(MailboxMessage, { mailboxId: a.mailbox.id, threadId: d.threadId, automatic: false, deletedAt: null, seq: { $gt: since } }, { orderBy: { seq: 'asc' }, limit: 20, refresh: true })
    if (rows.length) newer = { newest: await newestSeq(em, a.mailbox.id, d.threadId), messages: rows.map((m) => { let preview: string | null = null; try { preview = m.preview ? unseal(`mailbox_messages:${m.id}:preview`, m.preview) : null } catch { preview = null } return { fromName: m.fromName, fromAddress: m.fromAddress, sentAt: m.sentAt.toISOString(), preview } }) }
  }
  // What changed since the author submitted (the Secretary's edits, for the approver and for the author afterwards), and the record of the snapshots.
  const shots = await em.find(MailDraftRevision, { draftId: d.id }, { orderBy: { createdAt: 'desc', id: 'desc' }, refresh: true })
  let changes: FieldDiff[] = []
  const submitted = shots.find((r) => r.event === 'submitted')
  if (submitted && c) { try { changes = contentDiff(JSON.parse(unseal(`mail_draft_revisions:${submitted.id}:content`, submitted.content)) as Content, c) } catch { changes = [] } }
  let note: string | null = null
  try { note = d.note ? unseal(where(d.id, 'note'), d.note) : null } catch { note = null }
  // Who is editing, while the lease runs: the office's name, and whether it is the reader's own.
  let lease: DraftView['lease'] = null
  if (d.editorUserId && d.editorOfficeId && d.leaseUntil && d.leaseUntil.getTime() > Date.now()) lease = { office: (await em.findOne(Office, { id: d.editorOfficeId }, { fields: ['name'] }))?.name ?? '', mine: d.editorUserId === a.actor.id, until: d.leaseUntil.toISOString() }
  return {
    ...summary(d, c, a.actor.id), lease,
    files: (c?.files ?? []).map((f) => ({ id: f.id, name: f.name, size: f.size })), cc: c?.cc.join(', ') ?? '', body: c?.body ?? '', inReplyTo: !!c?.inReplyTo, threadId: d.threadId ?? null, note,
    changes, history: shots.map((r) => ({ event: r.event, revision: r.revision, at: r.createdAt.toISOString() })).reverse(), newer, cautions: a.level >= SEND && c && box ? cautions(c, box.address, earlier) : [],
    outbox: outbox ? { status: outbox.status === 'sending' && Date.now() - outbox.updatedAt.getTime() > STALE_MS ? 'uncertain' : outbox.status, notBefore: outbox.notBefore.toISOString(), error: outbox.lastError ?? null, copied: !!outbox.copiedAt } : null,
    mayEdit: (EDITABLE as readonly string[]).includes(d.state) || (d.state === 'submitted' && a.level >= SEND), maySend: a.level >= SEND, own: d.authorUserId === a.actor.id,
  }
}

// Attachments (docs/research/plan-mailboxes.md). A file attached to a draft is part of what is approved: the list (id, name, type, size, SHA-256) is in the sealed content and so in the
// approval hash, so adding or removing a file is an edit like any other (a new revision; a submitted draft is edited only by someone who may send, and then needs approving again).
// The bytes go to the file store (platform/filestore.ts, in every backup) before the transaction, and are removed again if it fails; the type is told from the name and the first bytes
// (attachment-rules.ts), never from what the browser said. Files are never shown in a page: they are only sent as downloads (app/mail/.../attachments, the same checks on every request).
// shortcut: the bytes are stored as they are, not sealed (the file store is outside the web root, mode 0600, and served only through the check below), as for the files module;
// seal them when a file store with sealing exists.
export async function addAttachment(idValue: unknown, revisionValue: unknown, rawName: unknown, bytes: Uint8Array): Promise<{ revision: number }> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const seen = revisionOf(revisionValue)
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_TOTAL) throw refuse(bytes instanceof Uint8Array && bytes.length ? 'TOO_BIG' : 'BAD_INPUT')
  checkFile(rawName, bytes, []) // the kind, before anything is written
  const fileId = randomUUID(), sha256 = createHash('sha256').update(bytes).digest('hex')
  await put(fileId, bytes)
  try {
    return await mutate(a, DRAFT, async (em, c) => {
      await open(em, c)
      const draft = await load(em, c, id)
      const editable = (EDITABLE as readonly string[]).includes(draft.state) || (draft.state === 'submitted' && c.level >= SEND)
      if (!editable || draft.revision !== seen) throw refuse('CHANGED')
      take(draft, c)
      const before = read(draft)
      const { name, type } = checkFile(rawName, bytes, before.files)
      const file: Attached = { id: fileId, name, type, size: bytes.length, sha256 }
      em.create(MailAttachment, { id: fileId, mailboxId: c.mailbox.id, draftId: draft.id, size: bytes.length, sha256 })
      return changed(em, c, draft, { ...before, files: [...before.files, file] }, 'mail.draft.attached', before.files.length)
    })
  } catch (error) { unlink(fileId); throw error }
}
// Takes one attachment off the draft and saves that as a new revision.
export async function removeAttachment(idValue: unknown, fileValue: unknown, revisionValue: unknown): Promise<{ revision: number }> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const fileId = uuid(fileValue), seen = revisionOf(revisionValue)
  return mutate(a, DRAFT, async (em, c) => {
    await open(em, c)
    const draft = await load(em, c, id)
    const editable = (EDITABLE as readonly string[]).includes(draft.state) || (draft.state === 'submitted' && c.level >= SEND)
    if (!editable || draft.revision !== seen) throw refuse('CHANGED')
    take(draft, c)
    const before = read(draft)
    if (!before.files.some((f) => f.id === fileId)) throw refuse('NOT_FOUND')
    await em.nativeDelete(MailAttachment, { id: fileId, draftId: draft.id }) // the bytes go with the next sweep of the file store
    return changed(em, c, draft, { ...before, files: before.files.filter((f) => f.id !== fileId) }, 'mail.draft.detached', before.files.length)
  })
}
// The content with its new list of files: sealed again, hashed again, a new revision; the history entry has the counts only.
async function changed(em: EntityManager, c: Ctx, draft: MailDraft, content: Content, action: string, from: number) {
  draft.content = seal(where(draft.id, 'content'), JSON.stringify(content))
  draft.contentHash = hashOf(c.mailbox.id, content)
  const was = draft.revision
  draft.revision += 1
  if (draft.state === 'returned') draft.state = 'editing'
  draft.updatedAt = new Date()
  if (draft.authorUserId !== c.a.actor.id) await snapshot(em, c, draft, 'edited')
  return { result: { revision: draft.revision }, entry: entry(c, draft, action, { revision: { from: was, to: draft.revision }, files: { from, to: content.files.length } }) }
}

// One attached file for download, after the same checks as reading the draft (mailbox.view and the draft's visibility) on every request: the draft's own office or a sender, and a private
// conversation's drafts at level 4 only. Gives the stored name, type, size and hash; the route reads the bytes and sends them as an attachment.
export async function attachmentOf(idValue: unknown, fileValue: unknown): Promise<Attached> {
  const { a, id } = await ofDraft(idValue, DRAFT)
  const fileId = uuid(fileValue)
  const em = await entityManager()
  const d = await em.findOne(MailDraft, { id, mailboxId: a.mailbox.id }, { refresh: true })
  if (!d || (a.level < SEND && d.authorOfficeId !== a.actor.officeId)) throw refuse('NOT_FOUND')
  if (d.threadId && a.level < MANAGE && !(await em.count(MailboxThread, { id: d.threadId, visibility: 'shared' }))) throw refuse('NOT_FOUND')
  const file = read(d).files.find((f) => f.id === fileId)
  if (!file || !(await em.count(MailAttachment, { id: fileId, draftId: id }))) throw refuse('NOT_FOUND')
  return file
}
