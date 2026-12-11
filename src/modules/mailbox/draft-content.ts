import { createHash } from 'node:crypto'
import type { Attached } from './attachment-rules'
import { addressOf, refuse } from './schemas'

// What a draft says, checked and fixed before it is sealed, and the hash that approval covers (docs/research/mailbox-approval-design.md, section 2). Pure: no database. The
// content is exactly what goes out: the To and Cc addresses, the subject, the plain text and which message it answers. Errors are BAD_INPUT.
export type Content = { to: string[]; cc: string[]; subject: string; body: string; inReplyTo: string | null; files: Attached[] }
export const MAX_RECIPIENTS = 20, SUBJECT_MAX = 255, BODY_MAX = 20_000, NOTE_MAX = 1000
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const BODY_CONTROL = /[^\P{Cc}\n\r\t]|[\p{Cf}\p{Zl}\p{Zp}]/u // a text may have line breaks and tabs, nothing else of that kind

// A list of addresses: an array, or text split at commas, semicolons and line breaks. Each one plain, lower-cased, none twice.
export function addressesOf(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;\n]/) : value == null ? [] : (() => { throw refuse('BAD_INPUT') })()
  const out: string[] = []
  for (const part of parts) {
    if (typeof part !== 'string') throw refuse('BAD_INPUT')
    if (!part.trim()) continue
    const address = addressOf(part)
    if (!out.includes(address)) out.push(address)
  }
  return out
}

// Checks what the form sent and returns the draft's content: recipients, subject, text and the reply link.
export function contentOf(input: Record<string, unknown>, inReplyTo: string | null, files: Attached[] = []): Content {
  const to = addressesOf(input.to), cc = addressesOf(input.cc).filter((a) => !to.includes(a))
  if (!to.length || to.length + cc.length > MAX_RECIPIENTS) throw refuse('BAD_INPUT')
  const subject = typeof input.subject === 'string' ? input.subject.trim() : ''
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').trim() : ''
  if (!subject || subject.length > SUBJECT_MAX || CONTROL.test(subject)) throw refuse('BAD_INPUT') // a line break in a subject would add a header
  if (!body || body.length > BODY_MAX || BODY_CONTROL.test(body)) throw refuse('BAD_INPUT')
  if (inReplyTo !== null && !/^<[^<>\s]{1,998}>$/.test(inReplyTo)) throw refuse('BAD_INPUT')
  return { to, cc, subject, body, inReplyTo, files }
}
// A note to the author or the approver: non-empty, short, with no control characters.
export function noteOf(value: unknown): string {
  const note = typeof value === 'string' ? value.trim() : ''
  if (!note || note.length > NOTE_MAX || BODY_CONTROL.test(note)) throw refuse('BAD_INPUT')
  return note
}

// SHA-256 over a fixed-order JSON of the mailbox and the content, with a version so the recipe can change one day.
export const hashOf = (mailboxId: string, c: Content): string => createHash('sha256').update(JSON.stringify({ v: 2, mailbox: mailboxId, to: c.to, cc: c.cc, subject: c.subject, body: c.body, inReplyTo: c.inReplyTo, files: (c.files ?? []).map((f) => [f.id, f.name, f.type, f.size, f.sha256]) })).digest('hex')

// What the approver is asked to look at before approving: anything that makes this mail unusual. Words, not codes.
export function cautions(c: Content, mailboxAddress: string, earlier: readonly string[]): string[] {
  const out: string[] = []
  const domain = (a: string) => a.slice(a.lastIndexOf('@') + 1)
  const known = new Set(earlier.map((a) => a.toLowerCase()))
  if ([...c.to, ...c.cc].some((a) => !known.has(a) && domain(a) !== domain(mailboxAddress))) out.push('It goes to an address that has not written to this mailbox, outside the lodge’s own domain.')
  if (c.to.length + c.cc.length > 5) out.push(`It goes to ${c.to.length + c.cc.length} people.`)
  if (c.files?.length) out.push(`It has ${c.files.length} attached ${c.files.length === 1 ? 'file' : 'files'}. Open ${c.files.length === 1 ? 'it' : 'each one'} and check it before you approve.`)
  return out
}
