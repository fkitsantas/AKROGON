import { closeSync, constants, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, utimesSync } from 'node:fs'
import path from 'node:path'
import { ID, storePath, storeRoot } from './filestore'

// The files of a backup (#126, #129): beside <name> there is a folder <name>.files with a hard link <id> to each live file's bytes in the store, so every file is in every
// backup without a copy, and a file removed afterwards keeps its bytes until that backup is replaced. A link, never a copy: if the disk cannot link (NO_LINKS), the backup is refused
// (shortcut: no copy fallback, because a lodge with gigabytes of photos could not copy them inside a request; upgrade by moving the work into jobs). No `server-only`: tests run it directly.
/** A live file as the dump lists it. */
export type Listed = { id: string; size: number; sha256: string }
const failure = (code: string) => Object.assign(new Error(code), { code })
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
/** The name of the folder of links that belongs to a backup. */
export const filesFolder = (backup: string) => `${backup}.files`

// An onLine hook for verifyBackup: collects the live (not removed) rows of the `files` table, and every row of `mail_attachments` (files attached to mail drafts, which have no removed_at: a removed one has no row), as the dump goes past. A row that names a path or a size that cannot be right is BAD_BACKUP.
/** Returns `onLine` (pass it to verifyBackup) and the `entries` it collects. */
export function manifest() {
  const entries: Listed[] = []
  let at: { id: number; size: number; sha256: number; removed: number } | null = null
  let kept = false // mail_attachments: no removed_at column
  const onLine = (text: string) => {
    if (text[0] === '{') {
      const head = JSON.parse(text) as { table?: string; columns?: { name: string }[] }
      if (!head.table) return
      const index = (name: string) => head.columns?.findIndex((c) => c.name === name) ?? -1
      kept = head.table === 'mail_attachments'
      at = head.table === 'files' || kept ? { id: index('id'), size: index('size'), sha256: index('sha256'), removed: kept ? 0 : index('removed_at') } : null
      if (at && Object.values(at).some((i) => i < 0)) throw failure('BAD_BACKUP')
    } else if (at) {
      const row = JSON.parse(text) as (string | null)[]
      if (!kept && row[at.removed] !== null) return
      const [id, size, sha256] = [row[at.id], Number(row[at.size]), row[at.sha256]]
      if (typeof id !== 'string' || !ID.test(id) || !Number.isSafeInteger(size) || size < 0 || typeof sha256 !== 'string') throw failure('BAD_BACKUP')
      entries.push({ id, size, sha256 })
    }
  }
  return { entries, onLine }
}

function syncFolder(dir: string) { const fd = openSync(dir, constants.O_RDONLY); try { fsyncSync(fd) } finally { closeSync(fd) } }

// Links each file into `dir` (new, with an existing parent) and compares the size of the link with the row's. Codes: FILE_MISSING (no bytes in the store: the file is damaged),
// FILE_CHANGED (other size than the row), NO_LINKS (this disk cannot hard-link between the two folders), TOO_SLOW.
/** Hard-links each file into a new folder `dir`. Takes at most until `deadline`. */
export function linkInto(entries: Listed[], dir: string, deadline = Infinity, root = storeRoot()): void {
  mkdirSync(dir, { mode: 0o700 })
  let n = 0
  for (const { id, size } of entries) {
    if (++n % 256 === 0 && Date.now() > deadline) throw failure('TOO_SLOW')
    const target = path.join(dir, id)
    try { linkSync(storePath(id, root), target) } catch (error) {
      const code = codeOf(error)
      if (code === 'ENOENT') throw failure('FILE_MISSING')
      throw ['EXDEV', 'EPERM', 'EMLINK', 'ENOTSUP', 'EOPNOTSUPP'].includes(code ?? '') ? failure('NO_LINKS') : error
    }
    const s = lstatSync(target)
    if (!s.isFile() || s.size !== size) throw failure('FILE_CHANGED')
  }
  syncFolder(dir)
}

// Each file has a link of the right size in `dir`. The pre-update gate and a restore both ask this before they rely on a backup.
/** Throws FILES_MISSING unless every file has a link of the right size in `dir`. */
export function checkLinks(entries: Listed[], dir: string): void {
  for (const { id, size } of entries) {
    try { const s = lstatSync(path.join(dir, id)); if (s.isFile() && s.size === size) continue } catch { /* missing */ }
    throw failure('FILES_MISSING')
  }
}

// Before a restore: every file the backup names that is not in the store is linked back from the backup's folder. Additive and idempotent (a file already there stays as it is).
// The mtime is set to now so that the sweep (orphans older than 24 hours) cannot take a file whose row has not come back yet.
/** Puts back, from the backup's folder, files the store lacks. Safe to run again. */
export function relink(entries: Listed[], dir: string, root = storeRoot()): void {
  checkLinks(entries.filter(({ id }) => { try { return !lstatSync(storePath(id, root)).isFile() } catch { return true } }), dir)
  for (const { id } of entries) {
    const to = storePath(id, root)
    try { lstatSync(to); continue } catch { /* missing: link it */ }
    mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 })
    try { linkSync(path.join(dir, id), to) } catch (error) { if (codeOf(error) !== 'EEXIST') throw failure(['EXDEV', 'EPERM', 'EMLINK'].includes(codeOf(error) ?? '') ? 'NO_LINKS' : 'FAILED') }
    const now = new Date(); utimesSync(to, now, now)
  }
}

// Bytes that only this backup holds: links whose store file is gone (the file was removed and swept since).
/** Size of the bytes that only this backup holds. */
export function heldBytes(dir: string): number {
  let total = 0
  try { for (const name of readdirSync(dir)) { const s = lstatSync(path.join(dir, name)); if (s.isFile() && s.nlink === 1) total += s.size } } catch { /* no folder */ }
  return total
}
