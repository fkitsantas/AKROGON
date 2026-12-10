// No 'server-only': plain rules, no database.
// Same origin, from what the browser itself says (Sec-Fetch-Site cannot be set by a page), else from the Origin header against the host. A POST with neither is refused;
// a GET with neither is allowed, because it only reads and some browsers send nothing on a same-origin GET.
export function sameOrigin(headers: { get(name: string): string | null }, post: boolean): boolean {
  const site = headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = headers.get('origin'), host = headers.get('x-forwarded-host') ?? headers.get('host')
  if (!origin) return !post
  try { return !!host && new URL(origin).host === host } catch { return false }
}
