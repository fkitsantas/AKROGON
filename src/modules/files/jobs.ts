import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { attachedIds } from '../../platform/db/files'
import { enqueue } from '../../platform/db/jobs'
import type { Handlers } from '../../platform/jobs'
import { AuditEntry } from '../audit/entities'
import { audited, type Actor } from '../audit/service'
import { addNotices } from '../notices/service'
import { OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, type Body } from '../offices/permissions'
import { File, FileUpload, FileUploadPart } from './entities'
import { unlinkIncoming } from '../../platform/filestore'
import { scrubSlice, sweepSlice, type SweepCursor } from './sweep'

// The jobs that keep the store clean (docs/research/plan-members-and-files.md, section 8; #126). The tick enqueues each once a day (enqueueDaily). A run works about 20 seconds, which is inside the
// job's lease, and a run that is not finished enqueues the next slice with its place in the payload (a new job, so a lost runner loses nothing: both kinds are repeatable).
//   files.sweep  unlinks store entries that have no row (after 24 hours), the bytes of removed files whose delete_after has passed (the row stays), and unfinished uploads older than 24 hours; and first it aborts every upload past its expires_at (24 hours after its last part).
//   files.scrub  hashes live files, the one checked longest ago first, and sets verified_at on a match.
// A file that fails (missing, or other bytes than its sha256) gets a `file.damaged` entry in the history, at the degree of the file and with no name or title, and a notice to each Administrator.
// verified_at is NOT set then. NOTE FOR THE PRE-UPDATE GATE (F5): refuse while a live file has a `file.damaged` entry newer than its verified_at (or any, when verified_at is null): a later
// scrub that finds the file whole sets verified_at past the entry and so lifts the refusal by itself.
const SLICE_MS = 20_000
const day = () => new Date().toISOString().slice(0, 10)
const fileCheckActor: Actor = { kind: 'schedule', id: null, name: 'Scheduled file check', officeId: null, officeName: null }
const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback)

// The two kinds the tick enqueues once a day.
export const DAILY = ['files.sweep', 'files.scrub']
// Queues each kind once for today (the key holds the day, so a second call adds nothing).
export async function enqueueDaily(em: EntityManager, kinds: readonly string[] = DAILY): Promise<void> {
  for (const kind of kinds) await enqueue(em, { kind, key: `${kind}:${day()}` })
}
// Queues the next slice of a run that did not finish, with its place in the payload.
const next = (em: EntityManager, kind: string, payload: Record<string, unknown>) => em.transactional((tx) => enqueue(tx, { kind, key: `${kind}:${payload.day}:${payload.seq}`, payload }))

// One slice of files.sweep: aborts lapsed uploads, then unlinks orphaned and removed bytes (sweep.ts).
async function sweep(payload: Record<string, unknown>) {
  const em = await entityManager()
  const seq = Number(payload.seq) || 0, started = text(payload.day, day())
  const lapsed = await em.find(FileUpload, { state: { $in: ['open', 'finishing'] }, expiresAt: { $lt: new Date() } }, { fields: ['id'], disableIdentityMap: true }) // no part for 24 hours: aborted, its space freed
  for (const { id } of lapsed) {
    await em.nativeUpdate(FileUpload, { id, state: { $in: ['open', 'finishing'] } }, { state: 'aborted', reserved: 0, updatedAt: new Date() })
    await em.nativeDelete(FileUploadPart, { uploadId: id })
    unlinkIncoming(id)
  }
  const from = { phase: payload.phase, after: payload.after } as SweepCursor
  const cursor: SweepCursor = ['store', 'incoming', 'removed'].includes(from.phase) && (from.after === null || typeof from.after === 'string') ? from : { phase: 'store', after: null }
  const { next: more } = await sweepSlice({
    rowsOf: async (ids) => (ids.length ? new Set([...(await em.find(File, { id: { $in: ids } }, { fields: ['id'], disableIdentityMap: true })).map((f) => f.id), ...(await attachedIds(em, ids))]) : new Set()), // a file of the files module, or one attached to a mail draft
    incomingInUse: async (ids) => (ids.length ? new Set((await em.find(FileUpload, { id: { $in: ids }, state: { $in: ['open', 'finishing'] } }, { fields: ['id'], disableIdentityMap: true })).map((u) => u.id)) : new Set()),
    removedDue: async (after, limit) => (await em.find(File, { removedAt: { $ne: null }, deleteAfter: { $lt: new Date() }, ...(after ? { id: { $gt: after } } : {}) }, { orderBy: { id: 'asc' }, limit, fields: ['id'], disableIdentityMap: true })).map((f) => f.id),
  }, cursor, Date.now() + SLICE_MS)
  if (more) await next(em, 'files.sweep', { day: started, seq: seq + 1, ...more })
}

// Records a file that failed its check: one history entry and a notice to the Administrators, once until the file is next verified.
async function damaged(em: EntityManager, id: string) {
  const file = await em.findOne(File, { id, removedAt: null }, { disableIdentityMap: true })
  if (!file) return
  // Once per failure: not again while the history already holds an entry newer than the last good check.
  if ((await em.count(AuditEntry, { action: 'file.damaged', recordId: id, ...(file.verifiedAt ? { createdAt: { $gt: file.verifiedAt } } : {}) })) > 0) return
  const admins = (await em.find(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, capacity: 'holder', activeMarker: 1 }, { fields: ['userId'] })).map((a) => a.userId)
  await audited(fileCheckActor, async (tx) => {
    await addNotices(tx, admins, { kind: 'file.damaged', officeId: ADMIN_OFFICE_ID, officeName: ADMIN_OFFICE_NAME }) // no file name, title or id in it
    return { result: undefined, entry: { action: 'file.damaged', recordType: 'file', recordId: id, body: file.body as Body, visibleRank: file.minRank } }
  })
}

// One slice of files.scrub: hashes files, oldest check first (sweep.ts).
async function scrub(payload: Record<string, unknown>) {
  const em = await entityManager()
  const seq = Number(payload.seq) || 0, started = text(payload.day, day()), since = new Date(text(payload.since, new Date().toISOString()))
  const failed = Array.isArray(payload.failed) ? payload.failed.filter((v): v is string => typeof v === 'string') : []
  const result = await scrubSlice({
    next: async (bad) => {
      const except = bad.length ? { id: { $nin: bad } } : {}
      const found = (await em.findOne(File, { removedAt: null, verifiedAt: null, ...except }, { orderBy: { id: 'asc' }, fields: ['id', 'sha256'], disableIdentityMap: true }))
        ?? (await em.findOne(File, { removedAt: null, verifiedAt: { $lt: since }, ...except }, { orderBy: { verifiedAt: 'asc', id: 'asc' }, fields: ['id', 'sha256'], disableIdentityMap: true }))
      return found && { id: found.id, sha256: found.sha256 }
    },
    verified: async (id) => { await em.nativeUpdate(File, { id, removedAt: null }, { verifiedAt: new Date() }) },
    failed: (id) => damaged(em, id),
  }, failed, Date.now() + SLICE_MS)
  if (result.more) await next(em, 'files.scrub', { day: started, seq: seq + 1, since: since.toISOString(), failed: result.failed })
}

// The two daily jobs. Both are repeatable: a slice that was lost is simply run again.
export const fileHandlers: Handlers = {
  'files.sweep': { repeatable: true, run: ({ payload }) => sweep(payload) },
  'files.scrub': { repeatable: true, run: ({ payload }) => scrub(payload) },
}
