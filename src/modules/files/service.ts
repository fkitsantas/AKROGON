import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import { officer, refuse, type Officer, uuid } from '../members/shared'
import type { Body } from '../offices/permissions'
import { File } from './entities'
import { degree, description, entry, myDegree, retry, title } from './shared'
import { deleteBytes } from './storage'

// Moving, removing and describing files (adding is uploads.ts) (docs/research/plan-members-and-files.md, section 9, P7). Every function checks files.manage in the body it is given AND the actor's own degree
// in that body, read through the one door (memberAccess): an officer who is not a linked member of the body, or has no degree there, manages nothing. A file may be added at, and moved or removed
// from or to, a degree at or below the officer's own, and never above: the answer for a file above the officer's degree is the answer for a file that does not exist (NOT_FOUND). No override exists,
// and the Administrator office alone holds nothing here. After the lock on the file (or the officer's own membership, for an addition) what decides is read again: the permission, the open body,
// the degree. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ABOVE_DEGREE (adding above one's own degree: it names nothing hidden), UNCHANGED, CHANGED. The audit entries carry no title, name or degree in `changes` (they have none), and `visibleRank` = the degree of the file, so the history shows them only to
// people who may open that degree. Nothing here logs, and no notice or email is made for a file.
// The live file of this body, locked, that the officer's degree reaches; anything else is "no such file".
async function mine(em: EntityManager, actor: Officer, body: Body, id: string): Promise<{ file: File; rank: number }> {
  const file = await em.findOne(File, { id, body, removedAt: null }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  const rank = await myDegree(em, actor, body)
  if (!file || file.minRank > rank) throw refuse('NOT_FOUND')
  return { file, rank }
}

// What the screen needs to draw the forms: the officer's own degree in the body, or null for someone who may manage nothing there. Display only; every change checks again.
export async function filingView(body: Body): Promise<{ rank: number } | null> {
  try {
    const actor = await officer('files.manage', body)
    return { rank: await (await entityManager()).transactional((tx) => myDegree(tx, actor, body)) } // myDegree reads under locks, which need a transaction
  } catch (error) { if ((error as Error).message === 'FORBIDDEN') return null; throw error }
}

// Move a file to another degree. Both the degree it has and the one it is moved to must be at or below the officer's own. Takes effect on the next request of everyone.
export async function moveFile(body: Body, fileId: unknown, newRank: unknown): Promise<void> {
  const actor = await officer('files.manage', body)
  const id = uuid(fileId), to = degree(newRank)
  try {
    await audited(actor, async (em) => {
      const { file, rank } = await mine(em, actor, body, id)
      if (to > rank) throw refuse('NOT_FOUND') // the same answer as for a file that does not exist
      if (to === file.minRank) throw refuse('UNCHANGED')
      const higher = Math.max(file.minRank, to)
      file.minRank = to
      await em.flush()
      return { result: undefined, entry: entry('file.moved', id, body, higher) }
    })
  } catch (error) { retry(error) }
}

// Change the title and the description of a file the officer's degree reaches. Neither is ever written to the history.
export async function editFile(body: Body, fileId: unknown, input: Record<string, unknown>): Promise<void> {
  const actor = await officer('files.manage', body)
  const id = uuid(fileId), text = title(input.title), about = description(input.description)
  try {
    await audited(actor, async (em) => {
      const { file } = await mine(em, actor, body, id)
      file.title = text
      file.description = about
      await em.flush()
      return { result: undefined, entry: entry('file.edited', id, body, file.minRank) }
    })
  } catch (error) { retry(error) }
}

// Erasure of a person in one body (members/personal.ts, inside its transaction): the name copied onto the files of THAT body (every body when `body` is null: the last erasure) that these users added becomes `name`. The user id and the office stay, so the history still says who added a file.
export const renameAdder = (em: EntityManager, body: string | null, userIds: string[], name: string) => em.nativeUpdate(File, { ...(body ? { body } : {}), addedByUserId: { $in: userIds } }, { addedByName: name })

// Remove a file: hidden at once; its bytes are marked for the sweep (an hour later, storage.ts) in the same transaction, and its row stays (who added it, when, and who removed it).
export async function removeFile(body: Body, fileId: unknown): Promise<void> {
  const actor = await officer('files.manage', body)
  const id = uuid(fileId)
  try {
    await audited(actor, async (em) => {
      const { file } = await mine(em, actor, body, id)
      file.removedAt = new Date()
      file.removedByUserId = actor.id
      await deleteBytes(em, id)
      await em.flush()
      return { result: undefined, entry: entry('file.removed', id, body, file.minRank) }
    })
  } catch (error) { retry(error) }
}
