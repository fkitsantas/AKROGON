import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { audited, type Entry } from '../audit/service'
import { memberAccess } from '../members/access'
import { Membership, Person } from '../members/entities'
import { officer, refuse, type Officer, uuid } from '../members/shared'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { isRank } from '../levels/ladder'
import { File } from './entities'
import { deleteBytes, writeBytes } from './storage'

// Adding, moving, removing and describing files (docs/research/plan-members-and-files.md, section 9, P7). Every function checks files.manage in the body it is given AND the actor's own degree
// in that body, read through the one door (memberAccess): an officer who is not a linked member of the body, or has no degree there, manages nothing. A file may be added at, and moved or removed
// from or to, a degree at or below the officer's own, and never above: the answer for a file above the officer's degree is the answer for a file that does not exist (NOT_FOUND). No override exists,
// and the Administrator office alone holds nothing here. After the lock on the file (or the officer's own membership, for an addition) what decides is read again: the permission, the open body,
// the degree. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ABOVE_DEGREE (adding above one's own degree: it names nothing hidden), UNCHANGED, CHANGED, NOT_READY (the bytes cannot
// be stored yet: storage.ts). The audit entries carry no title, name or degree in `changes` (they have none), and `visibleRank` = the degree of the file, so the history shows them only to
// people who may open that degree. Nothing here logs, and no notice or email is made for a file.
const TITLE_BAD = /[\p{Cc}‪-‮⁦-⁩]/u
const description = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (text.length > 500 || /[\p{Cc}‪-‮⁦-⁩]/u.test(text.replace(/[\r\n\t]/g, ' '))) throw refuse('BAD_INPUT')
  return text || null
}
function title(value: unknown): string {
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (!text || text.length > 150 || TITLE_BAD.test(text)) throw refuse('BAD_INPUT')
  return text
}
const degree = (value: unknown): number => { const n = Number(value); if (typeof value === 'boolean' || value === '' || !isRank(n)) throw refuse('BAD_INPUT'); return n }
const retry = (error: unknown): never => { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
const entry = (action: string, id: string, body: Body, visibleRank: number): Entry => ({ action, recordType: 'file', recordId: id, body, visibleRank })

// Inside the transaction, after the lock: the officer still holds files.manage in the body, the body is open, and they are a linked member with a degree. Returns that degree.
async function myDegree(em: EntityManager, actor: Officer, body: Body): Promise<number> {
  const person = await em.findOne(Person, { userId: actor.id, anonymisedAt: null, deletedAt: null })
  if (person) await em.findOne(Membership, { personId: person.id, body }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true }) // a degree being changed finishes first
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('files.manage')) throw forbidden()
  if (!(await openBodies(em)).includes(body)) throw forbidden()
  const access = await memberAccess(em, actor.id, body)
  if (!access || access.rank < 1) throw forbidden()
  return access.rank
}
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
    return { rank: await myDegree(await entityManager(), actor, body) }
  } catch (error) { if ((error as Error).message === 'FORBIDDEN') return null; throw error }
}

// Add a file: title, optional description, the degree that opens it (`minRank`, 1 to 4, at most the officer's own) and the bytes. The bytes cannot be stored yet (storage.ts), so after the
// checks this refuses with NOT_READY and nothing is written.
export async function addFile(body: Body, input: Record<string, unknown>): Promise<{ id: string }> {
  const actor = await officer('files.manage', body)
  const text = title(input.title), about = description(input.description), minRank = degree(input.minRank)
  try {
    return await audited(actor, async (em) => {
      if (minRank > (await myDegree(em, actor, body))) throw refuse('ABOVE_DEGREE')
      const id = crypto.randomUUID()
      const stored = await writeBytes(em, id, input)
      em.create(File, { id, body, minRank, title: text, description: about, fileName: String(input.fileName ?? 'file').slice(0, 100), size: stored.size, kind: stored.kind, sha256: stored.sha256, addedByUserId: actor.id, addedByName: actor.name, addedByOffice: actor.officeName ?? '' })
      return { result: { id }, entry: entry('file.added', id, body, minRank) }
    })
  } catch (error) { return retry(error) }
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

// Erasure of a person (members/personal.ts, inside its transaction): the name copied onto the files these users added becomes `name`. The user id and the office stay, so the history still says who added a file.
export const renameAdder = (em: EntityManager, userIds: string[], name: string) => em.nativeUpdate(File, { addedByUserId: { $in: userIds } }, { addedByName: name })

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
