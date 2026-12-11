import 'server-only'
import { LockMode } from '@mikro-orm/core'
import { randomUUID } from 'node:crypto'
import { seal, unseal } from '../../platform/credentials'
import { entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import type { Handlers } from '../../platform/jobs'
import { withImap } from '../../platform/imap'
import { Office } from '../offices/entities'
import { Mailbox, MailboxFolder, MailboxMessage, MailboxThread } from './entities'
import { cutoff, incoming, MAX_MESSAGES, previewOf, type Fetched, type Incoming } from './parse'

// Receiving (docs/research/plan-mailboxes.md, step 4). Fetching happens only in the job `mailbox.sync`, which the tick runs: no permanent worker, nothing kept in memory, and one
// run is short (a deadline of 15 seconds, at most 3 batches of 100 headers), then it writes its cursor and queues the next run. The job has no person: it is queued by the
// schedule below or by `requestSync` (store.ts), which checks the permission. It reads only the INBOX, only headers, flags and a 160-character preview (sealed), never a body.
// Reading is read-only: nothing is ever changed or deleted on the server by a sync, and retention (pruneMailbox) removes only Akrogon's own copies. Deleting on the server happens
// only when a person asks in Akrogon (delete.ts), and a message deleted that way is never brought back here: its row stays, hidden, and its Message-ID hash is known.
// shortcut: INBOX only (no folders list), no search, and a message deleted on the server by someone else stays here until retention removes it; add folders and a sweep with the screens that need them.
export const BATCH = 100, BATCHES = 3, DEADLINE_MS = 15_000, PREVIEW_BYTES = 4096, PRUNE_AT_ONCE = 500
const FOLDER = 'INBOX'
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const previewWhere = (id: string) => `mailbox_messages:${id}:preview`

// Locks the mailbox row (read) and then the folder row (write), in this order everywhere, and answers null when the mailbox is gone or paused, or its office is archived
// (nothing is fetched for an archived office; if the office is restored, syncing resumes by itself).
type Tx = Awaited<ReturnType<typeof entityManager>>
const officeOpen = async (em: Tx, officeId: string) => (await em.count(Office, { id: officeId, archivedAt: null })) > 0
async function lockedFolder(tx: Tx, mailboxId: string, folderId: string) {
  const mailbox = await tx.findOne(Mailbox, { id: mailboxId }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true, fields: ['id', 'status', 'officeId'] })
  if (!mailbox || mailbox.status !== 'active' || !(await officeOpen(tx, mailbox.officeId))) return null
  return tx.findOne(MailboxFolder, { id: folderId, mailboxId }, lockWrite)
}

// The folder's UIDVALIDITY changed: UIDs mean something else now. The messages keep their rows (threads, links and drafts hang on them) with no UID, the cursor starts again,
// and the next reads match each message to its row again by its Message-ID hash (ingestBatch). Rows that are never matched are removed by `dropUnmatched` when the pass ends.
export async function resetFolder(mailboxId: string, folderId: string, uidValidity: number): Promise<void> {
  await (await entityManager()).transactional(async (tx) => {
    const folder = await lockedFolder(tx, mailboxId, folderId)
    if (!folder || folder.uidValidity === uidValidity) return
    await tx.nativeUpdate(MailboxMessage, { folderId }, { uid: null })
    folder.uidValidity = uidValidity
    folder.lastUid = 0
  })
}
// After a folder is read in full, removes the stored messages the server no longer has (no UID).
export async function dropUnmatched(mailboxId: string, folderId: string): Promise<void> {
  await (await entityManager()).transactional(async (tx) => {
    if (!(await lockedFolder(tx, mailboxId, folderId))) return
    const gone = await tx.find(MailboxMessage, { folderId, uid: null }, { fields: ['id', 'threadId'] })
    if (!gone.length) return
    await tx.nativeDelete(MailboxMessage, { id: { $in: gone.map((m) => m.id) } })
    await recount(tx, [...new Set(gone.map((m) => m.threadId))])
  })
}
async function recount(tx: Tx, threadIds: string[]) {
  for (const id of threadIds) {
    const left = await tx.count(MailboxMessage, { threadId: id })
    // A message a person deleted keeps its row (it stops the server's copy coming back, see delete.ts) but is not counted; a thread of nothing else is hidden, not removed.
    if (left) await tx.nativeUpdate(MailboxThread, { id }, { messageCount: await tx.count(MailboxMessage, { threadId: id, deletedAt: null }) })
    else await tx.nativeDelete(MailboxThread, { id })
  }
}

// Stores one batch and moves the cursor, in one transaction after the folder is locked and only if the cursor is still where the reader started ('stale' otherwise: another run
// has been here). Messages older than the retention are skipped but the cursor passes them. A message already known (same Message-ID hash) keeps its row, thread and seq and
// only gets its UID back and its flags; a copy of a known message in the same folder is not stored twice. Threads: by In-Reply-To, then References, else a new one.
export type Ready = Incoming & { preview: string | null }
export async function ingestBatch(mailboxId: string, folderId: string, from: number, last: number, batch: readonly Ready[], now = new Date()): Promise<'ok' | 'stale'> {
  return (await entityManager()).transactional(async (tx) => {
    const folder = await lockedFolder(tx, mailboxId, folderId)
    if (!folder || folder.lastUid !== from) return 'stale'
    const keep = batch.map((m) => ({ ...m, sentAt: new Date(m.sentAt) })).filter((m) => m.sentAt >= cutoff(now)) // a date may arrive as text from a test's JSON
    const known = new Map<string, MailboxMessage>()
    const hashes = [...new Set(keep.flatMap((m) => [m.idHash, ...(m.replyHash ? [m.replyHash] : []), ...m.referenceHashes]))]
    for (const row of hashes.length ? await tx.find(MailboxMessage, { mailboxId, messageIdHash: { $in: hashes } }) : []) known.set(row.messageIdHash, row)
    const threads = new Map<string, MailboxThread>()
    const threadOf = async (id: string) => threads.get(id) ?? (await tx.findOne(MailboxThread, { id }).then((t) => { if (t) threads.set(id, t); return t }))
    let seq = (await tx.find(MailboxMessage, { mailboxId }, { orderBy: { seq: 'desc' }, limit: 1, fields: ['seq'] }))[0]?.seq ?? 0
    for (const m of [...keep].sort((a, b) => a.uid - b.uid)) {
      const same = known.get(m.idHash)
      if (same) { // known: after a rebuild it gets its UID back; otherwise it is a copy and is left alone
        if (same.folderId === folderId && same.uid === null) { same.uid = m.uid; same.seen = m.seen; same.flagged = m.flagged }
        continue
      }
      let thread: MailboxThread | null | undefined = null
      for (const hash of [m.replyHash, ...[...m.referenceHashes].reverse()]) {
        const parent = hash ? known.get(hash) : undefined
        if (parent && (thread = await threadOf(parent.threadId))) break
      }
      thread ??= tx.create(MailboxThread, { id: randomUUID(), mailboxId, subject: m.subject, lastMessageAt: m.sentAt, messageCount: 0, visibility: 'shared', status: 'open' })
      threads.set(thread.id, thread)
      thread.messageCount += 1
      if (m.sentAt > thread.lastMessageAt) thread.lastMessageAt = m.sentAt
      const id = randomUUID()
      const row = tx.create(MailboxMessage, {
        id, mailboxId, folderId, threadId: thread.id, uid: m.uid, seq: ++seq, messageIdHash: m.idHash, messageId: m.messageId, inReplyToHash: m.replyHash, subject: m.subject, fromAddress: m.fromAddress,
        fromName: m.fromName, toAddresses: m.to, sentAt: m.sentAt, automatic: m.automatic, seen: m.seen, flagged: m.flagged, size: m.size, hasAttachments: m.hasAttachments,
        preview: m.preview ? seal(previewWhere(id), m.preview) : null,
      })
      known.set(m.idHash, row)
    }
    folder.lastUid = last
    return 'ok'
  })
}

// Read state changed elsewhere (the Secretary's phone): the flags of the newest messages are read again and the changed ones updated.
export async function applyFlags(mailboxId: string, folderId: string, flags: readonly { uid: number; seen: boolean; flagged: boolean }[]): Promise<void> {
  if (!flags.length) return
  await (await entityManager()).transactional(async (tx) => {
    if (!(await lockedFolder(tx, mailboxId, folderId))) return
    const rows = await tx.find(MailboxMessage, { folderId, uid: { $in: flags.map((f) => f.uid) } })
    const byUid = new Map(flags.map((f) => [f.uid, f]))
    for (const row of rows) { const f = byUid.get(row.uid!); if (f) { row.seen = f.seen; row.flagged = f.flagged } }
  })
}

// Retention (owner's decision, 10 December 2026): two years and at most 50,000 messages per mailbox, the oldest first, at most PRUNE_AT_ONCE in one run (a backlog goes over
// several runs). Threads left empty go; the others are counted again.
export async function pruneMailbox(mailboxId: string, options: { max?: number; now?: Date } = {}): Promise<number> {
  const max = options.max ?? MAX_MESSAGES
  return (await entityManager()).transactional(async (tx) => {
    if (!(await tx.findOne(Mailbox, { id: mailboxId }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true, fields: ['id'] }))) return 0
    const oldest = (where: object, limit: number) => tx.find(MailboxMessage, { mailboxId, ...where }, { orderBy: { sentAt: 'asc', id: 'asc' }, limit, fields: ['id', 'threadId'] })
    let doomed = await oldest({ sentAt: { $lt: cutoff(options.now) } }, PRUNE_AT_ONCE)
    const take = Math.min((await tx.count(MailboxMessage, { mailboxId })) - doomed.length - max, PRUNE_AT_ONCE - doomed.length)
    if (take > 0) { // over the cap: the oldest of the rest go too
      const ids = new Set(doomed.map((m) => m.id))
      doomed = [...doomed, ...(await oldest({}, doomed.length + take)).filter((m) => !ids.has(m.id)).slice(0, take)]
    }
    if (!doomed.length) return 0
    await tx.nativeDelete(MailboxMessage, { id: { $in: doomed.map((m) => m.id) } })
    await recount(tx, [...new Set(doomed.map((m) => m.threadId))])
    return doomed.length
  })
}

// One short run for one mailbox. Expected failures (the server is down, the login is refused) are written on the folder as a count and the run ends normally: a job that
// threw would be retried and then sit as "failed". Only the code of net-check.ts is ever kept; the server's words are not.
export async function syncMailbox(mailboxId: string): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS
  const em = await entityManager()
  const mailbox = await em.findOne(Mailbox, { id: mailboxId }, { refresh: true })
  if (!mailbox || mailbox.status !== 'active' || !(await officeOpen(em, mailbox.officeId))) return
  const find = () => em.findOne(MailboxFolder, { mailboxId, path: FOLDER }, { refresh: true })
  // Two first runs at once: the unique key lets one insert win, and both read the winner's row.
  const folder = (await find()) ?? (await em.insert(MailboxFolder, { id: randomUUID(), mailboxId, path: FOLDER, lastUid: 0, failures: 0 }).catch(() => null), (await find())!)
  let more = false
  try {
    const password = unseal(`mailboxes:${mailbox.id}:credential`, mailbox.credential)
    await withImap({ host: mailbox.imapHost, port: mailbox.imapPort, user: mailbox.username, password }, async (client) => {
      const lock = await client.getMailboxLock(FOLDER)
      try {
        const box = client.mailbox
        if (!box) return
        const validity = Number(box.uidValidity), next = box.uidNext
        if (folder.uidValidity !== validity) { await resetFolder(mailbox.id, folder.id, validity); folder.uidValidity = validity; folder.lastUid = 0 }
        let last = (await em.findOneOrFail(MailboxFolder, { id: folder.id }, { refresh: true })).lastUid
        for (let n = 0; n < BATCHES && last + 1 < next && Date.now() < deadline - 3000; n++) {
          const from = last + 1, to = Math.min(from + BATCH - 1, next - 1)
          const got: Fetched[] = []
          for await (const m of client.fetch(`${from}:${to}`, { uid: true, flags: true, envelope: true, size: true, bodyStructure: true, internalDate: true, headers: ['references', 'auto-submitted', 'precedence'] }, { uid: true })) got.push(m as unknown as Fetched)
          const ready: Ready[] = []
          for (const raw of got) {
            const m = incoming(raw)
            let preview: string | null = null
            if (m.textPart && m.sentAt >= cutoff() && Date.now() < deadline - 3000) { // not for mail older than the retention: it is dropped on storing // later messages of a slow run have no preview rather than a late run
              preview = await client.download(String(m.uid), m.textPart, { uid: true, maxBytes: PREVIEW_BYTES }).then(async ({ content }) => {
                if (!content) return null
                const chunks: Buffer[] = []
                for await (const chunk of content) chunks.push(Buffer.from(chunk))
                return previewOf(Buffer.concat(chunks).toString('utf8')) || null
              }).catch(() => null)
            }
            ready.push({ ...m, preview })
          }
          if ((await ingestBatch(mailbox.id, folder.id, last, to, ready)) === 'stale') return
          last = to
        }
        more = last + 1 < next
        if (!more) {
          await dropUnmatched(mailbox.id, folder.id)
          const flags: { uid: number; seen: boolean; flagged: boolean }[] = []
          if (last > 0) for await (const m of client.fetch(`${Math.max(1, last - 199)}:${last}`, { uid: true, flags: true }, { uid: true })) flags.push({ uid: m.uid, seen: !!m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged') })
          await applyFlags(mailbox.id, folder.id, flags)
        }
      } finally { lock.release() }
    })
    await pruneMailbox(mailbox.id)
    await em.nativeUpdate(MailboxFolder, { id: folder.id }, { failures: 0, syncedAt: new Date() })
  } catch (error) {
    const { code } = (error ?? {}) as { code?: string }
    if (code === 'SEAL_BAD' || ['CONNECT_FAILED', 'TLS_FAILED', 'LOGIN_FAILED', 'HOST_PRIVATE', 'DNS_FAILED', 'FAILED'].includes(code ?? '')) {
      await em.nativeUpdate(MailboxFolder, { id: folder.id }, { failures: folder.failures + 1 })
      return
    }
    throw error
  }
  if (more) await em.transactional((tx) => enqueue(tx, { kind: 'mailbox.sync', key: `mailbox.sync:${mailbox.id}:next:${Date.now()}`, payload: { mailboxId: mailbox.id } }))
}

export const mailboxHandlers: Handlers = {
  'mailbox.sync': { repeatable: true, run: async (job) => { await syncMailbox(String(job.payload.mailboxId)) } },
}

// Called by the tick: one job a mailbox in each interval (5 minutes; 15 after 3 failures in a row; an hour after 6), so a wrong password is tried a few times and then rarely.
// The key holds the interval's number, so two ticks queue one job.
export async function enqueueSyncs(now = new Date()): Promise<void> {
  const em = await entityManager()
  const all = await em.find(Mailbox, { status: 'active' }, { fields: ['id', 'officeId'] })
  const open = new Set((await em.find(Office, { id: { $in: [...new Set(all.map((b) => b.officeId))] }, archivedAt: null }, { fields: ['id'] })).map((o) => o.id))
  const boxes = all.filter((b) => open.has(b.officeId)) // an archived office's mailbox is not asked
  if (!boxes.length) return
  const failures = new Map((await em.find(MailboxFolder, { mailboxId: { $in: boxes.map((b) => b.id) } }, { fields: ['mailboxId', 'failures'] })).map((f) => [f.mailboxId, f.failures]))
  for (const { id } of boxes) {
    const f = failures.get(id) ?? 0, minutes = f >= 6 ? 60 : f >= 3 ? 15 : 5
    await em.transactional((tx) => enqueue(tx, { kind: 'mailbox.sync', key: `mailbox.sync:${id}:${minutes}:${Math.floor(now.getTime() / (minutes * 60_000))}`, payload: { mailboxId: id } }))
  }
}
