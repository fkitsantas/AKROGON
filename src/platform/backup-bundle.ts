import { createReadStream, lstatSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { ID } from './filestore'

// Streams a backup (the dump plus its linked files) as one tar for download, so a big backup needs no temporary copy and a download can resume (#142).

// The whole backup as one uncompressed ustar tar, made while it is sent: akrogon-backup/<name>, then akrogon-backup/files/<id> in sorted order, then two zero blocks.
// Nothing is written to disk. The size is known exactly, so a download can say its length and resume from any byte (a Range). No `server-only`: tests run it directly.
// shortcut: a file of 8 GiB or more does not fit a ustar size field (no pax extension), so the bundle is refused (TOO_BIG); upgrade by writing pax headers.
const BLOCK = 512
/** The folder every entry in the bundle sits in. */
export const TOP = 'akrogon-backup'
/** One file in the bundle: its name inside the tar, where it is on disk, and its size when it was listed. */
export type Entry = { name: string; path: string; size: number }
const padOf = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK
const failure = (code: string) => Object.assign(new Error(code), { code })

/** One ustar header block. Refuses with NAME_TOO_LONG (over 100 bytes) or TOO_BIG (8 GiB or more). */
export function header(name: string, size: number): Buffer {
  if (Buffer.byteLength(name) > 100) throw failure('NAME_TOO_LONG')
  if (size >= 8 ** 11) throw failure('TOO_BIG')
  const h = Buffer.alloc(BLOCK)
  const put = (text: string, at: number) => h.write(text, at, 'latin1')
  put(name, 0); put('0000600\0', 100); put('0000000\0', 108); put('0000000\0', 116)
  put(size.toString(8).padStart(11, '0') + '\0', 124); put('00000000000\0', 136) // mtime 0: the same bytes every time
  put('        ', 148); put('0', 156); put('ustar\0' + '00', 257)
  put(h.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  return h
}

// The dump first, then each file the backup's folder holds, by id. A file that is not a plain file is not followed (the folder holds only links we made).
/** Lists the dump and the files in the backup's folder, in a fixed order. Refuses with NOT_A_FILE. */
export function plan(dumpPath: string, dir: string): Entry[] {
  const entry = (name: string, file: string): Entry => { const s = lstatSync(file); if (!s.isFile()) throw failure('NOT_A_FILE'); return { name, path: file, size: s.size } }
  const ids = readdirSync(dir).filter((id) => ID.test(id)).sort()
  return [entry(`${TOP}/${path.basename(dumpPath)}`, dumpPath), ...ids.map((id) => entry(`${TOP}/files/${id}`, path.join(dir, id)))]
}
/** The exact length of the finished tar: each header, file and padding, and the two closing blocks. */
export const totalSize = (entries: Entry[]) => entries.reduce((sum, e) => sum + BLOCK + e.size + padOf(e.size), 0) + 2 * BLOCK
// Strong: the same name and length mean the same bytes, because a backup is never changed once it exists.
/** Strong validator of a backup download, so a resumed download is only joined to the same bytes. */
export const etagOf = (backup: string, total: number) => `"${backup}-${total}"`

// One Range header against a body of `total` bytes. Only a single range is served; any other form is answered in full, as the standard allows.
/** Returns the byte range to send, 'unsatisfiable' (answer 416), or null (send it all). */
export function parseRange(range: string | null, ifRange: string | null, total: number, etag: string): { start: number; end: number } | 'unsatisfiable' | null {
  const m = range && !(ifRange && ifRange !== etag) ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : total - Math.min(Number(m[2]), total)
  const end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
  if (!Number.isSafeInteger(start) || start >= total || end < start) return 'unsatisfiable'
  return { start, end }
}

// Bytes start..end (inclusive) of the bundle. A file that is shorter than when it was listed ends the stream with an error, so the client sees a broken download and not a wrong one.
/** Streams bytes start..end of the tar. Errors with FILE_CHANGED if a file is shorter than when it was listed. */
export function bundleStream(entries: Entry[], start = 0, end = totalSize(entries) - 1): Readable {
  async function* bytes() {
    let at = 0
    const zeros = (n: number) => Buffer.alloc(n)
    const segments: [number, () => Buffer, number?][] = []
    for (const e of entries) {
      segments.push([BLOCK, () => header(e.name, e.size)])
      segments.push([e.size, () => Buffer.alloc(0), 1]) // placeholder: the file is opened with its own range below
      segments.push([padOf(e.size), () => zeros(padOf(e.size))])
    }
    segments.push([2 * BLOCK, () => zeros(2 * BLOCK)])
    let entry = -1
    for (const [length, make, isFile] of segments) {
      if (isFile) entry++
      const from = Math.max(start - at, 0), to = Math.min(end - at, length - 1)
      at += length
      if (length === 0 || to < from) continue
      if (isFile) {
        let got = 0
        for await (const chunk of createReadStream(entries[entry]!.path, { start: from, end: to })) { got += (chunk as Buffer).length; yield chunk as Buffer }
        if (got !== to - from + 1) throw failure('FILE_CHANGED')
      } else yield make().subarray(from, to + 1)
    }
  }
  return Readable.from(bytes(), { objectMode: false })
}
