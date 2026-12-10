import { headers } from 'next/headers'
import { beat, leave } from '../../../modules/presence/service'

// The poll of "who is online" (#115): a POST from a page of the members' area, every ~15 s while visible, and once with ?leave when the page is closed.
// Same origin only (a cookie alone is not enough for a write), no caching, and nothing but names of offices comes back. The service checks the session and the office.
const NO_STORE = { 'cache-control': 'no-store' }
const refuse = (status: number) => Response.json({ error: status === 403 ? 'forbidden' : 'failed' }, { status, headers: NO_STORE })

export async function POST(request: Request) {
  const h = await headers()
  const origin = request.headers.get('origin')
  // sec-fetch-site is set by the browser and cannot be forged by a page; the Origin check covers a browser that does not send it.
  const site = h.get('sec-fetch-site')
  if ((site && site !== 'same-origin') || (!site && (!origin || new URL(origin).host !== h.get('host')))) return refuse(403)
  try {
    if (new URL(request.url).searchParams.has('leave')) { await leave(); return new Response(null, { status: 204, headers: NO_STORE }) }
    return Response.json({ online: await beat() }, { headers: NO_STORE })
  } catch (error) {
    return refuse((error as Error).message === 'FORBIDDEN' ? 403 : 503) // no table yet (an update not applied) or the database is away: the pill stays as it was
  }
}
