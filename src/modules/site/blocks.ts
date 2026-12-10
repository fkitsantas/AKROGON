// The block schema of a public page: Akrogon's own, so the editor can be replaced (risk R16, docs/architecture.md). A page is a list of blocks, stored as JSON and
// checked here before it is saved. Pure: no database. The output is built only from checked values and every text is escaped, so a block can carry no markup.
export const MAX_BLOCKS = 200
export const MAX_TEXT = 20000
export const MAX_ITEMS = 100

export type Block =
  | { type: 'heading'; level: 2 | 3 | 4; text: string }
  | { type: 'text'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string; by?: string }
  | { type: 'image'; mediaId: string; alt: string }
  | { type: 'button'; label: string; href: string }
  | { type: 'divider' }

export type Checked = { ok: true; blocks: Block[] } | { ok: false; errors: string[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
// Tab, line feed and carriage return are allowed in a text; every other control character is not.
const control = (s: string) => [...s].some((c) => { const n = c.charCodeAt(0); return n < 32 && n !== 9 && n !== 10 && n !== 13 })
const str = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !control(v)

// A link goes to a page of this site (starts with one "/"), an https address or an email address: never javascript:, data: or a scheme-relative "//host".
export const isSafeHref = (v: unknown): v is string => typeof v === 'string' && v.length <= 2000 && !/\s/.test(v) && !control(v) && (/^\/(?!\/)/.test(v) || /^https:\/\/[^/]+/i.test(v) || /^mailto:[^@\s]+@[^@\s]+$/i.test(v))

function one(raw: unknown): Block | string {
  if (!isObject(raw)) return 'is not a block'
  switch (raw.type) {
    case 'heading': return (raw.level === 2 || raw.level === 3 || raw.level === 4) && str(raw.text, 200) ? { type: 'heading', level: raw.level, text: raw.text } : 'needs a level of 2, 3 or 4 and a short text'
    case 'text': return str(raw.text) ? { type: 'text', text: raw.text } : 'needs text'
    case 'list': return typeof raw.ordered === 'boolean' && Array.isArray(raw.items) && raw.items.length > 0 && raw.items.length <= MAX_ITEMS && raw.items.every((i) => str(i, 500)) ? { type: 'list', ordered: raw.ordered, items: raw.items as string[] } : 'needs one to 100 items'
    case 'quote': return str(raw.text) && (raw.by === undefined || str(raw.by, 200)) ? { type: 'quote', text: raw.text, ...(raw.by === undefined ? {} : { by: raw.by as string }) } : 'needs text'
    case 'image': return typeof raw.mediaId === 'string' && UUID.test(raw.mediaId) && str(raw.alt, 300) ? { type: 'image', mediaId: raw.mediaId.toLowerCase(), alt: raw.alt } : 'needs a picture and a description of it for people who cannot see it'
    case 'button': return str(raw.label, 100) && isSafeHref(raw.href) ? { type: 'button', label: raw.label, href: raw.href } : 'needs a label and a safe link'
    case 'divider': return { type: 'divider' }
    default: return 'is of a kind that does not exist'
  }
}

// Every problem is reported, with the number of the block (from 1), so a person can mend them all at once. Extra fields are dropped, not stored.
export function checkBlocks(input: unknown): Checked {
  if (!Array.isArray(input)) return { ok: false, errors: ['The page must be a list of blocks.'] }
  if (input.length > MAX_BLOCKS) return { ok: false, errors: [`A page may have at most ${MAX_BLOCKS} blocks.`] }
  const blocks: Block[] = [], errors: string[] = []
  input.forEach((raw, i) => { const r = one(raw); if (typeof r === 'string') errors.push(`Block ${i + 1} ${r}.`); else blocks.push(r) })
  return errors.length ? { ok: false, errors } : { ok: true, blocks }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const paragraphs = (s: string) => s.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')

// The built-in layout's HTML. The picture is served by the public media route, whose address is made from the checked id alone.
export const blocksToHtml = (blocks: readonly Block[]): string => blocks.map((b) => {
  switch (b.type) {
    case 'heading': return `<h${b.level}>${esc(b.text)}</h${b.level}>`
    case 'text': return paragraphs(b.text)
    case 'list': return `<${b.ordered ? 'ol' : 'ul'}>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`
    case 'quote': return `<blockquote>${paragraphs(b.text)}${b.by ? `<footer>${esc(b.by)}</footer>` : ''}</blockquote>`
    case 'image': return `<img src="/site-media/${b.mediaId}" alt="${esc(b.alt)}">`
    case 'button': return `<p><a class="button" href="${esc(b.href)}">${esc(b.label)}</a></p>`
    case 'divider': return '<hr>'
  }
}).join('\n')

// Plain text of a page, for search and for the preview line of a list.
export const blocksToText = (blocks: readonly Block[]): string => blocks.map((b) => b.type === 'heading' || b.type === 'text' ? b.text : b.type === 'quote' ? b.text : b.type === 'list' ? b.items.join('\n') : b.type === 'button' ? b.label : b.type === 'image' ? b.alt : '').filter(Boolean).join('\n\n')
