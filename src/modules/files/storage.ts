import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { open, stat } from '../../platform/filestore'
import { File, MAX_FILE_BYTES } from './entities'

// The one boundary between the files module and their bytes, which are on disk (src/platform/filestore.ts), never in the database. Nothing else in
// src/modules/files touches the disk.
// writeBytes is a stub on purpose: the upload transport (step F3) is not built, so adding a file refuses with NOT_READY and changes nothing.
export type Stored = { size: number; sha256: string; kind: string }
export { MAX_FILE_BYTES }
export const REMOVAL_GRACE_MS = 60 * 60_000 // a removed file's bytes stay this long, then the sweep (step F4) unlinks them
const notReady = () => Object.assign(new Error('NOT_READY'), { code: 'NOT_READY' })

export async function writeBytes(_em: EntityManager, _fileId: string, _input: unknown): Promise<Stored> {
  throw notReady()
}

// Where the bytes are and how many, for streaming (step F2); null if they are not there.
export async function readBytes(_em: EntityManager, fileId: string): Promise<{ path: string; size: number } | null> {
  return stat(fileId)
}

// Until streaming (F2) the download route still sends one body.
export async function readWhole(em: EntityManager, fileId: string): Promise<Buffer | null> {
  const found = await readBytes(em, fileId)
  const file = found && open(fileId)
  if (!file) return null
  const chunks: Buffer[] = []
  for await (const chunk of file.stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

// Inside the removal's own transaction: the bytes are not unlinked here (a failed commit must not lose them) but marked, and the sweep unlinks them an hour later.
export async function deleteBytes(em: EntityManager, fileId: string, now = Date.now()): Promise<void> {
  await em.nativeUpdate(File, { id: fileId }, { deleteAfter: new Date(now + REMOVAL_GRACE_MS) })
}
