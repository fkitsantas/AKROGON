import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { adopt, assemble, freeBytes, incomingSlice, partWriter, unlink, unlinkIncoming, unlinkJoined } from '../../platform/filestore'
import { inMaintenance } from '../../platform/maintenance'
import { audited } from '../audit/service'
import { InstallationSettings } from '../lodge/installation'
import { memberAccess } from '../members/access'
import { officer, refuse, uuid, type Officer } from '../members/shared'
import { Office } from '../offices/entities'
import { forbidden } from '../offices/guard'
import { ADMIN_OFFICE_ID, type Body } from '../offices/permissions'
import { File, FileUpload, FileUploadPart, MAX_FILE_BYTES } from './entities'
import { degree, description, entry, myDegree, retry, title } from './shared'
import { DEFAULT_QUOTA, DISK_MARGIN, EXPIRES_MS, FINISH_TAKEOVER_MS, PART_SIZE, expectedPartSize, partsFor, sniffKind, type Kind } from './upload-rules'

// Adding a file is an upload in parts (#126, step F3): startUpload reserves the space and makes the upload; receivePart (called by the route PUT /files/uploads/<id>/parts/<n>) writes one part of
// 4 MiB to a file of its own, incoming/<id>/<n>.part, with no database connection held; finishUpload joins the recorded parts, hashes the whole, reads the kind from its bytes only, moves it into the store and, in one transaction, adds the row and the
// `file.added` entry. The upload's id becomes the file's id. Every call checks files.manage in the body, the officer's own degree and that the upload is the officer's own, again.
// The quota and the lock: startUpload and the last step of finishUpload lock the Administrator office row (a row that always exists), then read what the files and the open reservations add up to.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ABOVE_DEGREE, QUOTA, NO_SPACE, BAD_PART, BAD_TYPE, INCOMPLETE, CLOSED, CHANGED, MAINTENANCE.
const OPEN = ['open', 'finishing']
const full = (error: unknown) => ['ENOSPC', 'EDQUOT'].includes((error as { code?: string })?.code ?? '')

function declared(value: unknown): number {
  const n = typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > MAX_FILE_BYTES) throw refuse('BAD_INPUT')
  return n
}
const fileNameOf = (value: unknown): string => String(typeof value === 'string' ? value : 'file').replace(/\p{Cc}/gu, '').slice(0, 100) || 'file'

// shortcut: the live sizes are added up here, not by the database, so a start reads one number per file; upgrade to a SUM in src/platform/db if a lodge keeps tens of thousands of files.
async function usage(em: EntityManager, except?: string): Promise<{ used: number; quota: number }> {
  const quota = (await em.findOne(InstallationSettings, { slot: 1 }))?.filesQuotaBytes ?? DEFAULT_QUOTA
  const live = await em.find(File, { removedAt: null }, { fields: ['size'], disableIdentityMap: true })
  const open = await em.find(FileUpload, { state: { $in: OPEN }, ...(except ? { id: { $ne: except } } : {}) }, { fields: ['reserved'], disableIdentityMap: true })
  return { used: live.reduce((s, f) => s + Number(f.size), 0) + open.reduce((s, u) => s + Number(u.reserved), 0), quota }
}
const lockAdmin = (em: EntityManager) => em.findOne(Office, { id: ADMIN_OFFICE_ID }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })

export type Started = { id: string; partSize: number; parts: number }
// Start an upload: the same checks as adding a file (files.manage, the officer's own degree, a degree at or below it), then the quota (live files + open reservations + this size) and the free disk.
export async function startUpload(body: Body, input: Record<string, unknown>): Promise<Started> {
  const actor = await officer('files.manage', body)
  const text = title(input.title), about = description(input.description), minRank = degree(input.minRank), size = declared(input.size), name = fileNameOf(input.fileName)
  try {
    return await (await entityManager()).transactional(async (em) => {
      await lockAdmin(em)
      if (minRank > (await myDegree(em, actor, body))) throw refuse('ABOVE_DEGREE')
      const { used, quota } = await usage(em)
      if (used + size > quota) throw refuse('QUOTA')
      const free = freeBytes()
      if (free !== null && free < 2 * size + DISK_MARGIN) throw refuse('NO_SPACE')
      const id = randomUUID(), now = new Date()
      em.create(FileUpload, { id, body, actorUserId: actor.id, minRank, title: text, description: about, fileName: name, declaredSize: size, partSize: PART_SIZE, partsTotal: partsFor(size), state: 'open', reserved: size, expiresAt: new Date(now.getTime() + EXPIRES_MS), updatedAt: now })
      return { id, partSize: PART_SIZE, parts: partsFor(size) }
    })
  } catch (error) { return retry(error) }
}

// The officer's own upload, read now (no lock): NOT_FOUND for anything that is not theirs; FORBIDDEN when they may no longer file in that body.
async function mineNow(idValue: unknown): Promise<{ em: EntityManager; up: FileUpload; actor: Officer }> {
  const id = uuid(idValue), em = await entityManager()
  const up = await em.findOne(FileUpload, { id }, { refresh: true })
  if (!up) throw refuse('NOT_FOUND')
  const actor = await officer('files.manage', up.body as Body)
  if (up.actorUserId !== actor.id) throw refuse('NOT_FOUND')
  return { em, up, actor }
}
const rankNow = async (em: EntityManager, actor: Officer, up: FileUpload) => { const access = await memberAccess(em, actor.id, up.body as Body); if (!access || access.rank < 1 || up.minRank > access.rank) throw forbidden() }

// Ends an upload that will not finish: its bytes go, its reservation is released, its parts are forgotten.
async function closeUpload(em: EntityManager, id: string): Promise<void> {
  await em.nativeUpdate(FileUpload, { id, state: { $in: OPEN } }, { state: 'aborted', reserved: 0, updatedAt: new Date() })
  await em.nativeDelete(FileUploadPart, { uploadId: id })
  unlinkIncoming(id)
}

// What resuming needs: the parts that are in, and the sizes.
export async function uploadParts(idValue: unknown): Promise<{ state: string; partSize: number; parts: number; done: number[] }> {
  const { em, up, actor } = await mineNow(idValue)
  await rankNow(em, actor, up)
  const rows = await em.find(FileUploadPart, { uploadId: up.id }, { fields: ['n'], orderBy: { n: 'asc' }, disableIdentityMap: true })
  return { state: up.state, partSize: up.partSize, parts: up.partsTotal, done: rows.map((r) => r.n) }
}

export type PartMeta = { length: number | null; sha256: string | null }
// One part. `body` is the request's bytes, read once and never held whole. The length the client declared must be exactly the part's, and the sha256 it declared must be what arrived.
// No database connection is held while the bytes arrive (a slow phone takes half a minute a part, and shared hosts allow few connections): the part is written to a temporary file, hashed
// as it streams, and synced. Only then a short transaction locks the upload's row, requires `open` and not expired, moves the file onto <n>.part and records the part row. finishUpload's claim
// takes the same lock, so a part is either recorded before the claim (and joined) or refused CLOSED after it, and its file is never put in place. A part sent again replaces the earlier one atomically.
// A full disk ends the upload.
export async function receivePart(idValue: unknown, nValue: unknown, body: AsyncIterable<Uint8Array> | null, meta: PartMeta): Promise<{ n: number }> {
  if (inMaintenance()) throw refuse('MAINTENANCE')
  const { em, up, actor } = await mineNow(idValue)
  if (up.state !== 'open' || up.expiresAt.getTime() <= Date.now()) throw refuse('CLOSED')
  await rankNow(em, actor, up)
  const n = typeof nValue === 'number' ? nValue : Number(nValue), expected = expectedPartSize(Number(up.declaredSize), n, up.partSize)
  if (expected === null || meta.length !== expected || !body || !/^[0-9a-f]{64}$/.test(meta.sha256 ?? '')) throw refuse('BAD_PART')
  const free = freeBytes()
  if (free !== null && free < expected + DISK_MARGIN) throw refuse('NO_SPACE')
  const writer = partWriter(up.id, n), hash = createHash('sha256')
  let sha256 = ''
  try {
    let got = 0
    for await (const chunk of body) {
      if (got + chunk.length > expected) throw refuse('BAD_PART')
      writer.write(chunk)
      hash.update(chunk)
      got += chunk.length
    }
    if (got !== expected) throw refuse('BAD_PART')
    writer.done()
    sha256 = hash.digest('hex')
    if (sha256 !== meta.sha256) throw refuse('BAD_PART')
  } catch (error) {
    writer.discard()
    if (full(error)) { await closeUpload(em, up.id); throw refuse('NO_SPACE') }
    throw error
  }
  try {
    await em.transactional(async (tx) => {
      const locked = await tx.findOne(FileUpload, { id: up.id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (locked?.state !== 'open' || locked.expiresAt.getTime() <= Date.now()) throw refuse('CLOSED')
      writer.place()
      await tx.nativeDelete(FileUploadPart, { uploadId: up.id, n })
      await tx.insert(FileUploadPart, { uploadId: up.id, n, size: expected, sha256 })
      const now = new Date()
      await tx.nativeUpdate(FileUpload, { id: up.id }, { expiresAt: new Date(now.getTime() + EXPIRES_MS), updatedAt: now })
    })
  } catch (error) { writer.discard(); return retry(error) } // after `place` the temporary name is gone and discard does nothing
  return { n }
}

// Finish: the parts are all in, the whole is hashed once, its kind is read from its bytes, and it is stored. Calling it again for a finished upload answers the same file.
export async function finishUpload(idValue: unknown): Promise<{ id: string }> {
  const { em, up, actor } = await mineNow(idValue)
  const id = up.id
  if (up.state === 'done') return { id }
  if (up.state === 'aborted') throw refuse('CLOSED')
  await rankNow(em, actor, up) // refused early without ending the upload; the check under the lock in the last step is the one that decides
  const now = Date.now()
  const claimed = await em.nativeUpdate(FileUpload, { id, $or: [{ state: 'open', expiresAt: { $gt: new Date(now) } }, { state: 'finishing', updatedAt: { $lt: new Date(now - FINISH_TAKEOVER_MS) } }] }, { state: 'finishing', updatedAt: new Date(now) })
  if (!claimed) { // another finish has it, or has done it
    if ((await em.findOne(FileUpload, { id }, { refresh: true }))?.state === 'done') return { id }
    throw refuse('CHANGED')
  }
  const size = Number(up.declaredSize)
  const revert = () => em.nativeUpdate(FileUpload, { id, state: 'finishing' }, { state: 'open', updatedAt: new Date() })
  // Only the parts recorded before the claim are joined: one that arrives later was refused CLOSED and its file never put in place.
  const have = await em.find(FileUploadPart, { uploadId: id }, { fields: ['n', 'size'], orderBy: { n: 'asc' }, disableIdentityMap: true })
  if (have.length !== up.partsTotal || have.reduce((s, r) => s + r.size, 0) !== size || have.some((r, i) => r.n !== i)) { await revert(); throw refuse('INCOMPLETE') }
  let sha256: string, kind: Kind | null
  try {
    const joined = await assemble(id, have.map((r) => r.n))
    if (joined.size !== size) throw refuse('INCOMPLETE')
    sha256 = joined.sha256
    kind = sniffKind(incomingSlice(id, 0, 1024), incomingSlice(id, Math.max(0, size - 1024), 1024))
  } catch (error) {
    unlinkJoined(id); await revert()
    if (full(error)) throw refuse('NO_SPACE')
    throw error
  }
  if (!kind) { await closeUpload(em, id); throw refuse('BAD_TYPE') }
  try {
    adopt(id, id)
    await audited(actor, async (tx) => {
      await lockAdmin(tx)
      if (up.minRank > (await myDegree(tx, actor, up.body as Body))) throw refuse('ABOVE_DEGREE') // the degree was lowered since the upload began
      const { used, quota } = await usage(tx, id)
      if (used + size > quota) throw refuse('QUOTA')
      tx.create(File, { id, body: up.body, minRank: up.minRank, title: up.title, description: up.description, fileName: up.fileName, size, kind, sha256, addedByUserId: actor.id, addedByName: actor.name, addedByOffice: actor.officeName ?? '', verifiedAt: new Date() })
      await tx.nativeUpdate(FileUpload, { id }, { state: 'done', reserved: 0, updatedAt: new Date() })
      await tx.nativeDelete(FileUploadPart, { uploadId: id })
      return { result: undefined, entry: entry('file.added', id, up.body as Body, up.minRank) }
    })
  } catch (error) { unlink(id); await closeUpload(em, id); return retry(error) } // nothing was added: the bytes go and the upload ends (the person starts again)
  unlinkIncoming(id) // the folder of the parts
  return { id }
}

// Give up an upload: its bytes go and its space is free at once. Aborting an aborted one changes nothing; a finished or finishing one cannot be aborted.
export async function abortUpload(idValue: unknown): Promise<void> {
  const { em, up } = await mineNow(idValue)
  if (up.state === 'aborted') return
  if (up.state !== 'open') throw refuse('CHANGED')
  await closeUpload(em, up.id)
}
