import { createHash } from 'node:crypto'

// The pure part of reading mail: what the server says about a message, turned into what is stored (docs/research/plan-mailboxes.md, step 4). No database, no network, no
// message body is kept: only headers, flags, the size and a preview of 160 characters. Everything the server sends is untrusted text: control characters are removed and
// lengths are cut here, before anything is stored.
export type Fetched = {
  uid: number; flags?: Set<string>; size?: number; internalDate?: Date | string
  envelope?: { date?: Date | string; subject?: string; messageId?: string; inReplyTo?: string; from?: { name?: string; address?: string }[]; to?: { name?: string; address?: string }[] }
  bodyStructure?: Node; headers?: Buffer
}
export type Node = { part?: string; type?: string; disposition?: string; childNodes?: Node[] }
export type Incoming = {
  uid: number; messageId: string | null; idHash: string; replyHash: string | null; referenceHashes: string[]; subject: string; fromAddress: string; fromName: string; to: string
  sentAt: Date; automatic: boolean; seen: boolean; flagged: boolean; size: number; hasAttachments: boolean; textPart: string | null
}

export const KEEP_DAYS = 730, MAX_MESSAGES = 50_000, PREVIEW_CHARS = 160
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
// Text from a mail server made safe to store: control characters out, spaces folded, cut to `max`.
export const clean = (value: unknown, max: number): string => (typeof value === 'string' ? value : '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
// Message-IDs are compared lower-cased without the angle brackets; only the hash is stored.
export const idHash = (id: string) => createHash('sha256').update(id.trim().replace(/^<|>$/g, '').toLowerCase()).digest('hex')

// The first text/plain part (what a preview is made from), or null. A message that is not multipart has the part "1".
export function textPartOf(node: Node | undefined): string | null {
  if (!node) return null
  if (node.childNodes?.length) { for (const child of node.childNodes) { const found = textPartOf(child); if (found) return found } return null }
  return node.type?.toLowerCase() === 'text/plain' && node.disposition?.toLowerCase() !== 'attachment' ? (node.part ?? '1') : null
}
// True when any part of the message is an attachment.
export function hasAttachment(node: Node | undefined): boolean {
  if (!node) return false
  return node.disposition?.toLowerCase() === 'attachment' || !!node.childNodes?.some(hasAttachment)
}

// One header's value from the raw header lines the server sent (folded lines joined), or '' when it is not there.
export function headerOf(headers: Buffer | undefined, name: string): string {
  const text = headers?.toString('latin1').replace(/\r?\n[ \t]+/g, ' ') ?? ''
  return new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(text)?.[1]?.trim() ?? ''
}
// The Message-IDs of a References header, oldest first.
export const referencesOf = (headers: Buffer | undefined): string[] => (headerOf(headers, 'references').match(/<[^<>\s]{1,998}>/g) ?? []).slice(-20)
// Mail that no person wrote: Auto-Submitted other than "no", Precedence bulk, junk or auto_reply, and the mail system's own bounces. It does not hold a reply that is waiting
// for approval (a bounce or an out-of-office is not a message to read before answering).
export function automaticOf(headers: Buffer | undefined, fromAddress: string): boolean {
  const auto = headerOf(headers, 'auto-submitted').toLowerCase(), precedence = headerOf(headers, 'precedence').toLowerCase()
  return (!!auto && auto !== 'no') || ['bulk', 'junk', 'auto_reply'].includes(precedence) || /^(mailer-daemon|postmaster)@/.test(fromAddress)
}

const day = 86_400_000
// A fetched message as the row to store. A sent date far in the future is replaced by the arrival time.
export function incoming(m: Fetched, now = new Date()): Incoming {
  const e = m.envelope ?? {}
  const internal = m.internalDate ? new Date(m.internalDate) : now
  const stated = e.date ? new Date(e.date) : internal
  const sentAt = Number.isNaN(stated.getTime()) ? internal : stated.getTime() > now.getTime() + day ? internal : stated // a date far in the future would pin the message to the top
  const from = e.from?.[0]
  const messageId = clean(e.messageId, 998)
  return {
    uid: m.uid,
    messageId: /^<[^<>\s]+>$/.test(messageId) ? messageId : null,
    idHash: idHash(messageId || `no-id:${m.uid}`), // a message without a Message-ID is identified by its place (rematching after a UIDVALIDITY change then fails for it: it is read again as new)
    replyHash: e.inReplyTo && clean(e.inReplyTo, 998) ? idHash(clean(e.inReplyTo, 998)) : null,
    referenceHashes: referencesOf(m.headers).map(idHash),
    subject: clean(e.subject, 255),
    fromAddress: clean(from?.address, 254).toLowerCase(),
    fromName: clean(from?.name, 255),
    automatic: automaticOf(m.headers, clean(from?.address, 254).toLowerCase()),
    to: (e.to ?? []).slice(0, 20).map((a) => clean(a.address, 254).toLowerCase()).filter(Boolean).join(', '),
    sentAt: Number.isNaN(sentAt.getTime()) ? now : sentAt,
    seen: !!m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged'),
    size: Math.min(Math.max(0, Math.trunc(m.size ?? 0)), 2_000_000_000),
    hasAttachments: hasAttachment(m.bodyStructure),
    textPart: textPartOf(m.bodyStructure),
  }
}

// The preview: the first 160 characters of the text, whitespace collapsed, quoted lines ("> ...") left out.
export function previewOf(text: string): string {
  const body = text.split(/\r?\n/).filter((line) => !line.startsWith('>')).join(' ')
  return [...clean(body, 2000)].slice(0, PREVIEW_CHARS).join('')
}

// Older than the retention, or not worth fetching.
export const cutoff = (now = new Date()) => new Date(now.getTime() - KEEP_DAYS * day)
