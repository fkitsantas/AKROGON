import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, readSync, closeSync, constants, createReadStream, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeSync } from 'node:fs'
import path from 'node:path'
import { backupsFolder, shared } from './config'

// The only code that touches the bytes of files (docs/research/plan-members-and-files.md, section 8). They live on disk, never in the database, in
//   <shared>/files/store/<first two characters of the id>/<id>     the file, once it is whole
//   <shared>/files/incoming/<upload id>/<n>.part                   each part of an upload that is not finished (its own file, written without any database connection held)
//   <shared>/files/incoming/<upload id>.part                       the parts joined, only while a finish runs (and temporary files of put)
// Both are on one disk, so a finished upload is one rename, and a backup can hard-link every file (a link keeps the bytes of a removed file until the backup goes).
// A path is built only from a value that is a lowercase uuid, so nothing that came from a person can name another place.
/** A file id or upload id: a lowercase uuid, the only form that may become part of a path. */
export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const UNSAFE_PART = /^(public_html|www|html|releases|current|slot-.*)$/
const failure = (code: string) => Object.assign(new Error(code), { code })
const checked = (id: unknown): string => { if (typeof id !== 'string' || !ID.test(id)) throw failure('BAD_ID'); return id }

/** Part writes allowed at once per upload, and the age after which a leftover temporary part is ignored. */
export const MAX_IN_FLIGHT = 2, STALE_MS = 2 * 60_000
/** The folder of files, beside config.json in shared/, outside the web root and every release slot. */
export const storeRoot = () => path.join(shared(), 'files')

// The real place of a path that may not exist yet: its nearest existing parent, resolved, plus the rest.
function resolved(target: string): string {
  const rest: string[] = []
  for (let here = path.resolve(target); ; here = path.dirname(here)) {
    try { return path.join(realpathSync(here), ...rest) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || here === path.dirname(here)) throw error
      rest.unshift(path.basename(here))
    }
  }
}

// Files must never be inside the program (a release slot is replaced by an update) or the web root (the web server would serve them).
/** Throws STORE_UNSAFE if the folder lies in a release slot or a web root. */
export function assertSafeRoot(root: string): void {
  if (resolved(root).split(path.sep).some((part) => UNSAFE_PART.test(part))) throw failure('STORE_UNSAFE')
}

/** Where the file of this id lives. Throws BAD_ID for anything but a uuid. */
export const storePath = (id: unknown, root = storeRoot()) => { const ok = checked(id); return path.join(root, 'store', ok.slice(0, 2), ok) }
/** The joined file of an upload in parts, while a finish runs. */
export const incomingPath = (uploadId: unknown, root = storeRoot()) => path.join(root, 'incoming', `${checked(uploadId)}.part`)
/** The folder of the parts of one upload. */
export const partsFolder = (uploadId: unknown, root = storeRoot()) => path.join(root, 'incoming', checked(uploadId))
const partNumber = (n: unknown): number => { if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw failure('BAD_PART'); return n }
/** One part of an upload. Throws BAD_PART for a number that is not a whole number from 0. */
export const partPath = (uploadId: unknown, n: unknown, root = storeRoot()) => path.join(partsFolder(uploadId, root), `${partNumber(n)}.part`)

/** Makes the store folders with mode 0700, after checking the root is safe. */
export function ensureStore(root = storeRoot()): void {
  assertSafeRoot(root)
  for (const dir of [root, path.join(root, 'store'), path.join(root, 'incoming')]) { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700) }
}

function syncFolder(dir: string): void {
  try { const fd = openSync(dir, constants.O_RDONLY); try { fsyncSync(fd) } finally { closeSync(fd) } } catch { /* some systems cannot sync a folder */ }
}

// Written under a temporary name in incoming/, synced, then renamed: a file is whole or not there. Returns the number of bytes.
/** Stores bytes under an id and returns their size. The file is whole or absent. */
export async function put(id: unknown, data: Uint8Array | AsyncIterable<Uint8Array>, root = storeRoot()): Promise<number> {
  const final = storePath(id, root)
  ensureStore(root)
  const temporary = incomingPath(randomUUID(), root)
  const fd = openSync(temporary, 'wx', 0o600)
  let size = 0
  try {
    for await (const chunk of data instanceof Uint8Array ? [data] : data) { for (let at = 0; at < chunk.length;) at += writeSync(fd, chunk, at); size += chunk.length }
    fsyncSync(fd)
  } catch (error) { closeSync(fd); rmSync(temporary, { force: true }); throw error }
  closeSync(fd)
  try { mkdirSync(path.dirname(final), { recursive: true, mode: 0o700 }); renameSync(temporary, final) } catch (error) { rmSync(temporary, { force: true }); throw error }
  syncFolder(path.dirname(final))
  return size
}

// One part of an upload in parts: written, in order, to a temporary name of its own folder (no database is touched while the network is slow); `done` syncs and closes it, `place` renames it
// onto <n>.part (replacing an earlier try in one step) and is called only once the upload is known to be open; `discard` removes the temporary file. All three are safe to call twice.
/** Writes one part of an upload. Throws BUSY when too many parts are being written or this one is. */
export function partWriter(uploadId: unknown, n: unknown, root = storeRoot()) {
  ensureStore(root)
  const folder = partsFolder(uploadId, root), final = partPath(uploadId, n, root), temporary = path.join(folder, `${partNumber(n)}.tmp`)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // One write in flight per part and at most MAX_IN_FLIGHT parts per upload, so one uploader cannot fill the disk with simultaneous writes. A temporary file older than
  // STALE_MS is the leftover of a crashed write and is removed.
  const young = (file: string) => { try { return Date.now() - lstatSync(file).mtimeMs < STALE_MS } catch { return false } }
  const others = readdirSync(folder).filter((name) => /^\d+\.tmp$/.test(name) && name !== path.basename(temporary) && young(path.join(folder, name))).length
  if (others >= MAX_IN_FLIGHT) throw failure('BUSY')
  if (young(temporary)) throw failure('BUSY')
  rmSync(temporary, { force: true })
  let fd: number
  try { fd = openSync(temporary, 'wx', 0o600) } catch (error) { throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? failure('BUSY') : error }
  let held = true
  const close = () => { if (held) { held = false; closeSync(fd) } }
  return {
    write(chunk: Uint8Array): void { for (let at = 0; at < chunk.length;) at += writeSync(fd, chunk, at) },
    done(): void { if (held) try { fsyncSync(fd) } finally { close() } },
    place(): void { renameSync(temporary, final); syncFolder(folder) },
    discard(): void { close(); rmSync(temporary, { force: true }) },
  }
}
// The recorded parts, in the order given, joined into incoming/<upload id>.part (made new each time). Returns its size and sha256, from one pass over the bytes.
/** Joins the parts, in the order given, into the incoming file. Returns its size and sha256. */
export async function assemble(uploadId: unknown, ns: number[], root = storeRoot()): Promise<{ size: number; sha256: string }> {
  ensureStore(root)
  const hash = createHash('sha256'), fd = openSync(incomingPath(uploadId, root), 'w', 0o600)
  let size = 0
  try {
    for (const n of ns) {
      const from = openSync(partPath(uploadId, n, root), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const buffer = Buffer.alloc(256 * 1024)
        for (let got = readSync(from, buffer, 0, buffer.length, null); got > 0; got = readSync(from, buffer, 0, buffer.length, null)) {
          const chunk = buffer.subarray(0, got); hash.update(chunk); size += got
          for (let at = 0; at < got;) at += writeSync(fd, chunk, at, got - at)
        }
      } finally { closeSync(from) }
    }
    fsyncSync(fd)
  } finally { closeSync(fd) }
  return { size, sha256: hash.digest('hex') }
}
/** Size of the joined incoming file, or null. */
export function incomingSize(uploadId: unknown, root = storeRoot()): number | null {
  try { const s = lstatSync(incomingPath(uploadId, root)); return s.isFile() ? s.size : null } catch { return null }
}
// `length` bytes from `position` of the incoming file (fewer at the end).
export function incomingSlice(uploadId: unknown, position: number, length: number, root = storeRoot()): Buffer {
  const fd = openSync(incomingPath(uploadId, root), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try { const out = Buffer.alloc(length), n = readSync(fd, out, 0, length, position); return out.subarray(0, n) } finally { closeSync(fd) }
}
// The finished upload becomes the stored file in one rename (same disk), after its bytes are on disk.
/** Moves the joined incoming file into the store under its file id. */
export function adopt(uploadId: unknown, fileId: unknown, root = storeRoot()): void {
  const from = incomingPath(uploadId, root), final = storePath(fileId, root)
  const fd = openSync(from, constants.O_RDONLY); try { fsyncSync(fd) } finally { closeSync(fd) }
  mkdirSync(path.dirname(final), { recursive: true, mode: 0o700 })
  renameSync(from, final)
  syncFolder(path.dirname(final))
}
/** Free bytes on the disk of the store, or null if not known. */
export function freeBytes(root = storeRoot()): number | null {
  try { ensureStore(root); const { bavail, bsize } = statfsSync(root); return bavail * bsize } catch { return null }
}

// Size and place of a stored file, or null. Links are not followed.
/** Path and size of a stored file, or null. */
export function stat(id: unknown, root = storeRoot()): { path: string; size: number } | null {
  const file = storePath(id, root)
  try { const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); try { const s = fstatSync(fd); return s.isFile() ? { path: file, size: s.size } : null } finally { closeSync(fd) } } catch { return null }
}

// Bytes `start` to `end` inclusive (the whole file without a range), as a stream. The file is opened here, so a file removed afterwards does not break the answer.
/** Opens a stored file (or a range of it) for reading. Null if absent; throws BAD_RANGE for a range outside the file. */
export function open(id: unknown, range?: { start: number; end: number }, root = storeRoot()) {
  const file = storePath(id, root)
  let fd: number
  try { fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)) } catch { return null }
  const s = fstatSync(fd)
  const { start, end } = range ?? { start: 0, end: s.size - 1 }
  const bad = !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= s.size
  if (!s.isFile() || bad) { closeSync(fd); if (s.isFile() && range) throw failure('BAD_RANGE'); return null }
  return { size: s.size, start, end, stream: createReadStream('', { fd, start, end, highWaterMark: 256 * 1024 }) }
}

/** Removes a stored file. */
export const unlink = (id: unknown, root = storeRoot()): void => rmSync(storePath(id, root), { force: true })

// The joined file only (the parts stay, for another try).
export const unlinkJoined = (uploadId: unknown, root = storeRoot()): void => rmSync(incomingPath(uploadId, root), { force: true })
// Everything of an upload in incoming/: the joined file and the folder of its parts.
export const unlinkIncoming = (uploadId: unknown, root = storeRoot()): void => { rmSync(incomingPath(uploadId, root), { force: true }); rmSync(partsFolder(uploadId, root), { recursive: true, force: true }) }

// A walk of the store or of incoming/ for the sweep: names in order, at most `limit` per call, resumed after `after` (the key of the last entry of the call before). Only regular files
// (a link is never followed, so never listed; in incoming/ also an upload's folder of parts, whose time is that of its newest part) whose name is a uuid, and in the store only in the folder of their own first two characters. `id` is the file's or the upload's id.
/** One entry returned by walk(). */
export type Walked = { id: string; key: string; mtimeMs: number }
const dirents = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error } }
/** Lists the store or incoming area a page at a time, for the sweep. */
export function walk(area: 'store' | 'incoming', after: string | null, limit: number, root = storeRoot()): { entries: Walked[]; done: boolean } {
  const base = path.join(root, area), entries: Walked[] = []
  const groups = area === 'store' ? dirents(base).filter((d) => d.isDirectory() && /^[0-9a-f]{2}$/.test(d.name)).map((d) => d.name).sort() : ['']
  for (const group of groups) {
    if (after && group && group < after.slice(0, 2)) continue
    const found = dirents(path.join(base, group)).filter((d) => area === 'store' ? d.isFile() && ID.test(d.name) && d.name.startsWith(group) : (d.isDirectory() && ID.test(d.name)) || (d.isFile() && /^[0-9a-f-]{36}\.part$/.test(d.name) && ID.test(d.name.slice(0, 36)))).map((d) => d.name).sort()
    for (const name of found) {
      const key = group ? `${group}/${name}` : name
      if (after && key <= after) continue
      let mtimeMs: number
      try { const s = lstatSync(path.join(base, group, name)); if (!s.isFile() && !(area === 'incoming' && s.isDirectory())) continue; mtimeMs = s.mtimeMs } catch { continue } // gone since the listing
      if (entries.length >= limit) return { entries, done: false }
      entries.push({ id: area === 'store' ? name : name.slice(0, 36), key, mtimeMs })
    }
  }
  return { entries, done: true }
}

// Same disk as another folder (which need not exist yet: its nearest parent counts), so that links between them work.
/** True if hard links between the store and `other` can work. */
export function sameDevice(other: string, root = storeRoot()): boolean {
  const device = (target: string): number => { for (let here = resolved(target); ; here = path.dirname(here)) { try { return statSync(here).dev } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error } } }
  return device(root) === device(other)
}

// Makes a file in the store and a hard link to it in `folder`, as a backup will, then removes both. True only if the link was made to the same bytes.
/** Tests that this disk can make the hard links a backup needs. */
export function linkProbe(folder = backupsFolder(), root = storeRoot()): boolean {
  ensureStore(root)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const a = incomingPath(randomUUID(), root), b = path.join(folder, `.link-test-${randomUUID()}`)
  try {
    closeSync(openSync(a, 'wx', 0o600))
    linkSync(a, b)
    return statSync(a).nlink === 2 && statSync(a).ino === statSync(b).ino
  } catch { return false } finally { rmSync(a, { force: true }); rmSync(b, { force: true }) }
}

/** What the setup and Settings pages show about the store. */
export type StoreReadiness = { path: string; writable: boolean; sameDevice: boolean; link: boolean; freeBytes: number | null }
/** Checks the store: writable, same disk as backups, links possible, free space. */
export function readiness(root = storeRoot(), folder = backupsFolder()): StoreReadiness {
  let writable = false, device = false, link = false, freeBytes: number | null = null
  try { ensureStore(root); writable = true } catch { /* reported below */ }
  if (writable) {
    try { device = sameDevice(folder, root) } catch { /* not known */ }
    link = linkProbe(folder, root)
    try { const { bavail, bsize } = statfsSync(root); freeBytes = bavail * bsize } catch { /* not every host can say */ }
  }
  return { path: root, writable, sameDevice: device, link, freeBytes }
}
