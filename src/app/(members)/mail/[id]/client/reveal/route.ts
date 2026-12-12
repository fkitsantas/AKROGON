import { sameOrigin } from '../../../../../../modules/auth/same-origin'
import { revealClientSettings } from '../../../../../../modules/mailbox/client-grants'

export const dynamic = 'force-dynamic'

// The one answer in Akrogon that holds a mailbox password (#192). A POST only (a link or a prefetch cannot show it), from this site only, and never cached by the browser, a proxy or the back
// button. The service checks the live grant, the seat in the office and the sign-in, marks the grant as shown, and writes the history entry and the Administrators' notices before anything is shown;
// a second POST (a resubmitted form, a reload) is refused until the Administrator allows another view. The page is plain HTML with no script, and nothing in it is logged. A refusal says the same words
// for a missing mailbox, a missing grant and another person's. Every page has a way back.
const HEADERS = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, private, max-age=0', pragma: 'no-cache', vary: 'cookie', 'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}
const esc = (value: string | number) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const CSS = 'body{font:1.125rem/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}dt{font-weight:700;margin-top:1rem}dd{margin:0;font:1.25rem/1.6 ui-monospace,monospace;font-variant-ligatures:none;user-select:all;overflow-wrap:anywhere}a{display:inline-block;min-height:24px;padding:.25rem 0}a:focus-visible{outline:3px solid currentColor;outline-offset:2px}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}a{color:#9cf}}'
const page = (title: string, body: string, status = 200) => new Response(`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`, { status, headers: HEADERS })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const back = `<p><a href="/mail/${encodeURIComponent(id)}">Back to the mailbox</a></p>`
  if (!sameOrigin(request.headers, true)) return page('Not allowed', `<p>This can only be asked for from the Akrogon page.</p>${back}`, 403)
  try {
    const s = await revealClientSettings(id)
    const row = (name: string, value: string | number) => `<dt>${esc(name)}</dt><dd><span translate="no">${esc(value)}</span></dd>`
    return page(`Login settings for ${s.address}`, `<p>This is shown once. To see it again, ask the Administrator; each view is written in the history and the Administrators are told.</p>
<h2>Receiving mail (IMAP)</h2><dl>${row('Server', s.imapHost)}${row('Port', s.imapPort)}${row('Security', s.imapSecurity)}${row('User name', s.username)}${row('Password', s.password)}</dl>
<h2>Sending mail (SMTP)</h2><dl>${row('Server', s.smtpHost)}${row('Port', s.smtpPort)}${row('Security', s.smtpSecurity)}${row('User name', s.username)}${row('Password', s.password)}</dl>${back}`)
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'SIGN_IN_AGAIN') return page('Sign in again', `<p>For safety this needs a sign-in from the last 15 minutes, and yours is older. Nothing was shown. Sign in again with a new code, then ask again.</p><p><a href="/sign-in">Sign in</a></p>${back}`, 403)
    if (code === 'ALREADY_SHOWN') return page('Already shown', `<p>The login settings were shown once and cannot be shown again here. If you need them again, ask the Administrator to allow one more view.</p>${back}`, 409)
    if (code === 'UNREADABLE') return page('Not available', `<p>The saved password cannot be read. Ask the Administrator to enter it again. Nothing was shown.</p>${back}`, 409)
    if (code && code !== 'NOT_FOUND' && code !== 'BAD_INPUT') console.error('Client settings failed:', code)
    return page('Not available', `<p>This mailbox cannot be found, or you may not use it in your own mail client.</p>${back}`, 404)
  }
}
