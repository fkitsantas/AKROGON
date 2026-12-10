// The headers that keep theme code away from the members' area (docs/theme-strategy.md, "Security"; the experiment of #69, docs/research/plan-website.md). Pure: no request, no database.
// The public site and the members' area share one address. A themed page is sent sandboxed WITHOUT allow-same-origin, so its scripts run as a stranger: no cookies, no storage,
// no reading of members' pages. The sandbox, not the content security policy, is what holds (the experiment's control run); the policy only closes what is not needed.
// Never add allow-same-origin, allow-popups, allow-top-navigation, allow-modals or allow-downloads: each one was measured as the way out.
const SANDBOX = 'sandbox allow-forms allow-scripts'

// A script source an Administrator may allow: an https origin, nothing else (no path, wildcard, scheme list or keyword), so the line cannot be bent into another directive.
export const isScriptSource = (value: unknown): value is string => typeof value === 'string' && value.length <= 253 && /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/i.test(value)

// What every themed page and theme file is sent with. Inline script stays allowed (a theme is edited inside Akrogon); outside scripts only from the named sources.
export function publicPageHeaders(scriptSources: readonly string[] = []): Record<string, string> {
  const sources = [...new Set(scriptSources)].filter(isScriptSource)
  return {
    'content-security-policy': `${SANDBOX}; default-src 'self'; script-src 'self' 'unsafe-inline' ${sources.join(' ')}`.replace(/ +;/g, ';').trimEnd() + "; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
  }
}

// A theme file is fetched by a page whose origin is "null", so a font or a script module needs this to load. Public files only: never on a members' address.
export const themeFileHeaders = (scriptSources: readonly string[] = []): Record<string, string> => ({ ...publicPageHeaders(scriptSources), 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' })

// Every page that is not public (sign-in, members, offices, setup, administration). The opener policy closes window.name and window.opener in all three engines; the page can never be framed.
export const privatePageHeaders = (): Record<string, string> => ({ 'cross-origin-opener-policy': 'same-origin', 'content-security-policy': "frame-ancestors 'none'", 'x-content-type-options': 'nosniff' })

// Whether a request may change anything. A sandboxed page reports the origin "null" and WebKit sends the Lax cookie from a sandboxed frame, so this is a second layer beside Next's own
// check, which lets a request with no Origin through. Stricter: a change needs an Origin that is this very host, and Sec-Fetch-Site, when the browser sends it, must say same-origin.
// A mobile app does not come here: it signs in with a token (#132).
export function sameSiteOnly(method: string, headers: Pick<Headers, 'get'>, host: string): boolean {
  if (method === 'GET' || method === 'HEAD') return true
  const origin = headers.get('origin')
  if (!origin || origin === 'null') return false
  let from: string
  try { from = new URL(origin).host } catch { return false }
  if (from.toLowerCase() !== host.toLowerCase()) return false
  const site = headers.get('sec-fetch-site')
  return site === null || site === 'same-origin'
}
