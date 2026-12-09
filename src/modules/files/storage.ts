import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { FileData } from './entities'

// The one place that reads or writes the bytes of a file. Today they are one row of file_data (3 MiB at most); the owner may want files of about 100 MB, which one row, one request and the
// present backup cannot carry, so the storage will change. Everything else in src/modules/files goes through these three functions and never touches FileData.
// writeBytes is a stub on purpose: no upload transport, no size limit and no quota are built yet, so adding a file refuses with NOT_READY and changes nothing.
export type Stored = { size: number; sha256: string }
const notReady = () => Object.assign(new Error('NOT_READY'), { code: 'NOT_READY' })

export async function writeBytes(_em: EntityManager, _fileId: string, _input: unknown): Promise<Stored> {
  throw notReady()
}

export async function readBytes(em: EntityManager, fileId: string): Promise<Buffer | null> {
  const row = await em.findOne(FileData, { fileId })
  return row ? Buffer.from(row.data as Uint8Array) : null
}

// Inside the removal's own transaction: a removed file keeps its row in `files` and loses its bytes.
export async function deleteBytes(em: EntityManager, fileId: string): Promise<void> {
  await em.nativeDelete(FileData, { fileId })
}
