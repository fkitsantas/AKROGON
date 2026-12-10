import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import type { EntityManager } from '@mikro-orm/core'
import { put, unlink } from '../../platform/filestore'
import type { Actor } from '../audit/service'
import type { Body } from '../offices/permissions'
import { File } from './entities'
import { refuse } from '../members/shared'
import { lockAdmin, usage } from './shared'
import { deleteBytes } from './storage'

// How another module (the minutes) puts a file it made itself into the file store, so that it shows in Files at a degree and goes into every backup. Not a service for people: the caller has
// already checked who may do it, and runs `adopt` and `retire` inside its own transaction. The bytes are written first (`write`) and removed with `discard` if the transaction fails.
// Quota: `checkQuota` refuses with QUOTA, as adding a file does.
// Writes bytes to the store under a new id. Returns the id, size and SHA-256 for `adopt`.
export async function write(bytes: Uint8Array): Promise<{ id: string; size: number; sha256: string }> {
  const id = randomUUID()
  return { id, size: await put(id, bytes), sha256: createHash('sha256').update(bytes).digest('hex') }
}
// Removes bytes written by `write` when the caller's transaction failed.
export const discard = (id: string) => unlink(id)
// Creates the `files` row (kind pdf, no description) for bytes already written. The caller flushes it in its own transaction.
export function adopt(em: EntityManager, made: { id: string; size: number; sha256: string }, actor: Actor & { id: string }, file: { body: Body; minRank: number; title: string; fileName: string }): void {
  em.create(File, { id: made.id, body: file.body, minRank: file.minRank, title: file.title, description: null, fileName: file.fileName, size: made.size, kind: 'pdf', sha256: made.sha256, addedByUserId: actor.id, addedByName: actor.name, addedByOffice: actor.officeName ?? '', verifiedAt: new Date() })
}
// The earlier file is hidden at once and its bytes are left to the sweep (as removing a file does).
export async function retire(em: EntityManager, id: string, actor: { id: string }): Promise<void> {
  await em.nativeUpdate(File, { id, removedAt: null }, { removedAt: new Date(), removedByUserId: actor.id })
  await deleteBytes(em, id)
}
// Changes the degree of a generated file, as its minutes' degree changes.
export const moveGenerated = (em: EntityManager, id: string, minRank: number) => em.nativeUpdate(File, { id, removedAt: null }, { minRank })
// Inside the caller's transaction, after the earlier file (if any) was retired: locks the Administrator office row, as adding a file does, then refuses QUOTA when `size` no longer fits.
export async function checkQuota(em: EntityManager, size: number): Promise<void> {
  await lockAdmin(em)
  const { used, quota } = await usage(em)
  if (used + size > quota) throw refuse('QUOTA')
}
