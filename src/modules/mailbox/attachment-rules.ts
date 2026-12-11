import { refuse } from './schemas'

// What may be attached to a draft, and how a file is told apart from what it claims to be (docs/research/plan-mailboxes.md, attachments). Pure: no database and no disk.
// The type is decided here from the extension and the first bytes, never from what the browser said. Only a short list of document and picture kinds is allowed (no program,
// script, archive or web page), each at most MAX_BYTES, and at most MAX_TOTAL bytes in all for one draft. Errors: BAD_TYPE, TOO_BIG, TOO_MANY, BAD_INPUT.
export type Attached = { id: string; name: string; type: string; size: number; sha256: string }
export const MAX_TOTAL = 10 * 1024 * 1024, MAX_FILES = 10
const ZIP = [0x50, 0x4b, 0x03, 0x04]
const starts = (bytes: Uint8Array, magic: number[]) => magic.every((b, i) => bytes[i] === b)
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

// extension: [content type, a check of the first bytes]
const KINDS: Record<string, [string, (b: Uint8Array) => boolean]> = {
  pdf: ['application/pdf', (b) => starts(b, ascii('%PDF-'))],
  png: ['image/png', (b) => starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  jpg: ['image/jpeg', (b) => starts(b, [0xff, 0xd8, 0xff])],
  jpeg: ['image/jpeg', (b) => starts(b, [0xff, 0xd8, 0xff])],
  gif: ['image/gif', (b) => starts(b, ascii('GIF8'))],
  txt: ['text/plain', (b) => !b.includes(0)],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', (b) => starts(b, ZIP)],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', (b) => starts(b, ZIP)],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', (b) => starts(b, ZIP)],
  odt: ['application/vnd.oasis.opendocument.text', (b) => starts(b, ZIP)],
  ods: ['application/vnd.oasis.opendocument.spreadsheet', (b) => starts(b, ZIP)],
  odp: ['application/vnd.oasis.opendocument.presentation', (b) => starts(b, ZIP)],
}
export const EXTENSIONS = Object.keys(KINDS)

// The name kept: no folder, only letters, digits and " ._()-", at most 96 characters, with the extension of the kind. Whatever was sent in the name is otherwise dropped.
export function cleanName(raw: string): { name: string; ext: string } {
  const last = raw.split(/[\\/]/).at(-1) ?? ''
  const name = last.normalize('NFC').replace(/[^\p{L}\p{N} ._()-]/gu, '').replace(/ +/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 96)
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return { name, ext }
}

// Checks one file for a draft (name, type, bytes and the limits together with `already`); returns the cleaned name and type or refuses.
export function checkFile(rawName: unknown, bytes: Uint8Array, already: readonly Pick<Attached, 'size'>[]): { name: string; type: string } {
  if (typeof rawName !== 'string') throw refuse('BAD_INPUT')
  const { name, ext } = cleanName(rawName)
  const kind = KINDS[ext]
  if (!name || !kind) throw refuse('BAD_TYPE')
  if (!bytes.length) throw refuse('BAD_INPUT')
  if (already.length >= MAX_FILES) throw refuse('TOO_MANY')
  if (bytes.length + already.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) throw refuse('TOO_BIG')
  if (!kind[1](bytes)) throw refuse('BAD_TYPE') // the bytes are not what the name says
  return { name, type: kind[0] }
}

// The name in a Content-Disposition header: ASCII only, whatever was stored.
export const headerName = (stored: string): string => stored.replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(0, 96) || 'file'
