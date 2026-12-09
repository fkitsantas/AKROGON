// What a download of a file is sent with (docs/research/plan-members-and-files.md, section 9). No 'server-only': tests run it as it is.
// Always an attachment, never shown in the page; never cached by a browser, a shared cache or a CDN; no script and no same-origin if anything did render it.
export const NOT_FOUND = () => new Response('Not found.\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store, private, max-age=0', 'x-content-type-options': 'nosniff', vary: 'cookie' } })

// The name in the header: ASCII from [A-Za-z0-9 ._()-] only, whatever was stored, ending .pdf. No `filename*`, so no byte of the stored name reaches a header other than through this.
export function headerName(stored: string): string {
  const clean = (stored.split(/[\\/]/).at(-1) ?? '').replace(/[^A-Za-z0-9 ._()-]/g, '').replace(/ +/g, ' ').replace(/\.pdf$/i, '').trim().slice(0, 96)
  return `${clean || 'file'}.pdf`
}

export function downloadHeaders(stored: string, size: number): Record<string, string> {
  return {
    'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${headerName(stored)}"`, 'content-length': String(size),
    'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store, max-age=0', vary: 'cookie', 'content-security-policy': "sandbox; default-src 'none'",
    'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
  }
}
