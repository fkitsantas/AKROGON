import 'server-only'
import type { FilterQuery } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { memberBodies, requireMemberOf } from '../members/access'
import { forbidden } from '../offices/guard'
import { openBodies } from '../offices/bodies'
import { visibleBodies } from '../offices/shell'
import { isBody, type Body } from '../offices/permissions'
import { File } from './entities'
import { readBytes } from './storage'

// With service.ts (the writes) and storage.ts (the bytes), the only code that touches the File and FileData entities (lint: nothing outside src/modules/files may import them). This file is the only reader that lists or opens files for a person. A person sees the files of a body only
// when they are a linked, active or honorary member of it (members/access.ts, the single door), and then only those whose minimum degree is at or below their own degree in that
// body. Offices, titles, the Administrator office and a verified email add nothing. Every number, date and name returned is computed over the files the person may open and no other,
// so nothing here can say that a hidden file exists. Nothing here logs, and no message carries a title or a name. The degree is read from the database on every call.
// openFile reads only the row; the route then streams the bytes from disk (step F2), so a big file never sits in memory.
// One file as the list shows it: no name of who added it, no hash.
export type FileItem = { id: string; title: string; description: string | null; size: number; minRank: number; createdAt: string }
// One page of files. `next` is an opaque cursor, or null on the last page; `count` is all the files this person may open.
export type FileList = { items: FileItem[]; next: string | null; count: number }
const PAGE = 30
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The place of the last row of a page (time, id), as the history page does, so a file added meanwhile cannot move a row from one page to the next.
function position(cursor: string | undefined): { at: Date; id: string } | null {
  try {
    const [time, id] = JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString('utf8')) as [unknown, unknown]
    const at = new Date(typeof time === 'number' ? time : NaN)
    return typeof id === 'string' && UUID.test(id) && !Number.isNaN(at.getTime()) ? { at, id } : null
  } catch { return null }
}

// The bodies whose files this person is shown a tab for: the ones they belong to, as a member or by an office. Display only: listFiles decides what they may open.
export async function filesBodies(userId: string): Promise<Body[]> {
  const open = await openBodies()
  const mine = new Set<Body>([...(await visibleBodies(userId)), ...((await memberBodies(await entityManager(), [userId], open)).get(userId)?.bodies ?? [])])
  return open.filter((b) => mine.has(b))
}

// The files of the body this person may open, newest first, with how many there are in all (the same where, without the page). A person with no degree recorded gets the empty list a
// member with no files gets. A person who is not a member of the body is FORBIDDEN (the page answers both in the same words).
export async function listFiles(body: Body, filter: { query?: string; cursor?: string } = {}): Promise<FileList> {
  if (!isBody(body)) throw forbidden()
  const { access } = await requireMemberOf(body)
  if (access.rank < 1) return { items: [], next: null, count: 0 }
  const em = await entityManager()
  const and: FilterQuery<File>[] = [{ body, removedAt: null, minRank: { $lte: access.rank } }]
  const text = (filter.query ?? '').trim().slice(0, 100).toLocaleLowerCase()
  const after = position(filter.cursor)
  const fields = ['id', 'title', 'description', 'size', 'minRank', 'createdAt'] as const
  const orderBy = { createdAt: 'desc', id: 'desc' } as const
  type Row = Pick<File, 'id' | 'title' | 'description' | 'size' | 'minRank' | 'createdAt'>
  let rows: Row[], count: number
  if (text) {
    // A search ignores case, which LIKE does not on a database with a binary collation (every lodge's has one): the few files a person may see are read and matched here.
    const found = (await em.find(File, { $and: and }, { orderBy, fields })).filter((r) => r.title.toLocaleLowerCase().includes(text) || (r.description ?? '').toLocaleLowerCase().includes(text))
    count = found.length
    rows = found.filter((r) => !after || r.createdAt.getTime() < after.at.getTime() || (r.createdAt.getTime() === after.at.getTime() && r.id < after.id)).slice(0, PAGE + 1)
  } else {
    const paged = after ? [...and, { $or: [{ createdAt: { $lt: after.at } }, { createdAt: after.at, id: { $lt: after.id } }] }] : and
    ;[rows, count] = await Promise.all([em.find(File, { $and: paged }, { orderBy, limit: PAGE + 1, fields }), em.count(File, { $and: and })])
  }
  const last = rows[PAGE - 1]
  return {
    count,
    next: rows.length > PAGE && last ? Buffer.from(JSON.stringify([last.createdAt.getTime(), last.id])).toString('base64url') : null,
    items: rows.slice(0, PAGE).map((r) => ({ id: r.id, title: r.title, description: r.description ?? null, size: r.size, minRank: r.minRank, createdAt: r.createdAt.toISOString() })),
  }
}

// The file, or null: for a bad id, a removed or unknown file, no session, a person who is not a member of the file's own body (the body comes from the record, so the address needs none),
// a lowered or missing degree, a suspended or ended membership. One answer for every failure. The check is made on every call: nothing is remembered between requests. A request already
// past its check is not recalled if the degree changes meanwhile.
// What the download route needs to stream a file: the row only, never the bytes.
export type OpenedFile = { id: string; name: string; size: number; sha256: string; kind: string }
export async function openFile(id: unknown): Promise<OpenedFile | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null
  const em = await entityManager()
  const row = await em.findOne(File, { id, removedAt: null }, { fields: ['id', 'body', 'minRank', 'fileName', 'size', 'sha256', 'kind'] })
  let rank = 0
  try { rank = (await requireMemberOf((row?.body ?? 'lodge') as Body)).access.rank } catch (error) { if ((error as Error).message !== 'FORBIDDEN') throw error }
  if (!row || rank < row.minRank) return null
  return (await readBytes(em, row.id)) ? { id: row.id, name: row.fileName, size: Number(row.size), sha256: row.sha256, kind: row.kind } : null
}
