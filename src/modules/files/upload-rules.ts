// The rules of an upload in parts that need neither a database nor a disk (no 'server-only': tests run them as they are).
export const PART_SIZE = 4 * 2 ** 20 // every part but the last is this long; well under the 100 MB a request may carry through Cloudflare
export const DEFAULT_QUOTA = 10 * 2 ** 30 // the most the files may take until the Administrator sets another (installation_settings.files_quota_bytes)
export const DISK_MARGIN = 256 * 2 ** 20 // free disk that must remain after the declared size
export const EXPIRES_MS = 24 * 3600_000 // an upload that gets no part for this long is aborted by the sweep
export const FINISH_TAKEOVER_MS = 5 * 60_000 // a finish that has made no progress for this long may be taken over by another call

// The number of parts a file of `size` bytes needs.
export const partsFor = (size: number): number => Math.ceil(size / PART_SIZE)
// The length part `n` must have, or null if there is no such part: PART_SIZE, except the last, which is what is left.
export function expectedPartSize(declared: number, n: number, partSize = PART_SIZE): number | null {
  const parts = Math.ceil(declared / partSize)
  if (!Number.isInteger(n) || n < 0 || n >= parts) return null
  return n === parts - 1 ? declared - partSize * (parts - 1) : partSize
}
// A part number as it appears in the route: no sign, no leading zero, at most six digits.
export const PART_NUMBER = /^(0|[1-9]\d{0,5})$/

// The file kinds that can be stored; the same list as the `files_kind` check.
export type Kind = 'pdf' | 'epub' | 'mobi' | 'jpeg' | 'png' | 'webp' | 'heic'
// True when `text` is at `offset` in the bytes.
const at = (b: Uint8Array, offset: number, text: string): boolean => b.length >= offset + text.length && [...text].every((c, i) => b[offset + i] === c.charCodeAt(0))
// True when the byte values are at `offset`.
const has = (b: Uint8Array, offset: number, bytes: number[]): boolean => b.length >= offset + bytes.length && bytes.every((v, i) => b[offset + i] === v)

// The kind of a file from its bytes only, never from a name or a type the client sent. `head` is the first bytes (1 KB is enough) and `tail` the last 1 KB (or the whole file if smaller).
export function sniffKind(head: Uint8Array, tail: Uint8Array): Kind | null {
  if (at(head, 0, '%PDF-')) return Buffer.from(tail).includes('%%EOF') ? 'pdf' : null
  if (at(head, 0, 'PK\x03\x04')) { // a zip whose first entry is `mimetype`, stored, and reads application/epub+zip
    const nameLength = head.length > 29 ? head[26]! | (head[27]! << 8) : 0, extraLength = head.length > 29 ? head[28]! | (head[29]! << 8) : 0
    return nameLength === 8 && at(head, 30, 'mimetype') && at(head, 30 + nameLength + extraLength, 'application/epub+zip') ? 'epub' : null
  }
  if (at(head, 60, 'BOOKMOBI')) return 'mobi'
  if (has(head, 0, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (has(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (at(head, 0, 'RIFF') && at(head, 8, 'WEBP')) return 'webp'
  if (at(head, 4, 'ftyp') && ['heic', 'heix', 'mif1'].some((brand) => at(head, 8, brand))) return 'heic'
  return null
}
