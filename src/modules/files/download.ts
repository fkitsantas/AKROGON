// What a download of a file is sent with (docs/research/plan-members-and-files.md, section 9). No 'server-only': tests run it as it is.
// Always an attachment, never shown in the page; never cached by a browser, a shared cache or a CDN; no script and no same-origin if anything did render it.
// The one 404 for every file that cannot be sent, whatever the reason, so the answer says nothing about hidden files.
export const NOT_FOUND = () => new Response('Not found.\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store, private, max-age=0', 'x-content-type-options': 'nosniff', vary: 'cookie' } })

// Content type and extension for each stored kind.
const TYPES: Record<string, [string, string]> = {
  pdf: ['application/pdf', 'pdf'], epub: ['application/epub+zip', 'epub'], mobi: ['application/x-mobipocket-ebook', 'mobi'],
  jpeg: ['image/jpeg', 'jpg'], png: ['image/png', 'png'], webp: ['image/webp', 'webp'], heic: ['image/heic', 'heic'],
}

// The name in the header: ASCII from [A-Za-z0-9 ._()-] only, whatever was stored, ending with the extension of the kind. No `filename*`, so no byte of the stored name reaches a header other than through this.
export function headerName(stored: string, kind = 'pdf'): string {
  const ext = (TYPES[kind] ?? TYPES.pdf!)[1]
  const clean = (stored.split(/[\\/]/).at(-1) ?? '').replace(/[^A-Za-z0-9 ._()-]/g, '').replace(/ +/g, ' ').replace(new RegExp(`\\.${ext}$`, 'i'), '').trim().slice(0, 96)
  return `${clean || 'file'}.${ext}`
}

// The headers of a download: an attachment, sandboxed, uncached, with the file's SHA-256 as its ETag.
export function downloadHeaders(stored: string, size: number, kind = 'pdf', sha256?: string): Record<string, string> {
  return {
    'content-type': (TYPES[kind] ?? TYPES.pdf!)[0], 'content-disposition': `attachment; filename="${headerName(stored, kind)}"`, 'content-length': String(size),
    'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store, max-age=0', vary: 'cookie', 'content-security-policy': "sandbox; default-src 'none'",
    'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
    'accept-ranges': 'bytes', ...(sha256 ? { etag: `"${sha256}"` } : {}),
  }
}

// One byte range of a file of `size` bytes: {start, end} (inclusive), null to send the whole file (no header, another unit, several ranges), 'invalid' for a 416.
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header || !/^bytes\s*=/i.test(header)) return null
  const spec = header.slice(header.indexOf('=') + 1).trim()
  if (spec.includes(',')) return null
  const m = /^(\d*)-(\d*)$/.exec(spec)
  if (!m || (!m[1] && !m[2])) return 'invalid'
  const a = m[1] ? Number(m[1]) : null, b = m[2] ? Number(m[2]) : null
  if ((a !== null && !Number.isSafeInteger(a)) || (b !== null && !Number.isSafeInteger(b))) return 'invalid'
  if (a === null) return b! > 0 && size > 0 ? { start: Math.max(0, size - b!), end: size - 1 } : 'invalid'
  if (a >= size || (b !== null && b < a)) return 'invalid'
  return { start: a, end: Math.min(b ?? size - 1, size - 1) }
}

// What to send for one request that has already passed the access check: the status, the headers and the bytes to read (null for 416). An If-Range that is not exactly our ETag gets the whole file.
export function plan(file: { name: string; size: number; sha256: string; kind: string }, request: Headers): { status: 200 | 206 | 416; headers: Record<string, string>; range: { start: number; end: number } | null } {
  const etag = `"${file.sha256}"`, ifRange = request.get('if-range')
  const parsed = ifRange !== null && ifRange.trim() !== etag ? null : parseRange(request.get('range'), file.size)
  if (parsed === 'invalid') return { status: 416, headers: { ...downloadHeaders(file.name, 0, file.kind, file.sha256), 'content-range': `bytes */${file.size}` }, range: null }
  if (!parsed) return { status: 200, headers: downloadHeaders(file.name, file.size, file.kind, file.sha256), range: null }
  return { status: 206, headers: { ...downloadHeaders(file.name, parsed.end - parsed.start + 1, file.kind, file.sha256), 'content-range': `bytes ${parsed.start}-${parsed.end}/${file.size}` }, range: parsed }
}
