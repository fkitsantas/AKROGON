import { headers } from 'next/headers'
import { liveNotices } from '../../../modules/notices/service'

// The poll of live notices (#190): a GET from a page of the members' area, every ~15 s while visible. Signed-in person only (their own notices, nothing else),
// same origin only, never cached, and it does not move the session's idle time. Kind and link only: the page it links to checks permission itself.
const NO_STORE = { 'cache-control': 'no-store' }
const refuse = (status: number) => Response.json({ error: status === 401 ? 'sign-in' : status === 403 ? 'forbidden' : 'failed' }, { status, headers: NO_STORE })

export async function GET(request: Request) {
  const h = await headers()
  const origin = request.headers.get('origin')
  // sec-fetch-site is set by the browser and cannot be forged by a page; the Origin check covers a browser that does not send it.
  const site = h.get('sec-fetch-site')
  if ((site && site !== 'same-origin') || (!site && (!origin || new URL(origin).host !== h.get('host')))) return refuse(403)
  try {
    const answer = await liveNotices(new URL(request.url).searchParams.get('since'))
    return answer ? Response.json(answer, { headers: NO_STORE }) : refuse(401)
  } catch {
    return refuse(503) // no table yet (an update not applied) or the database is away: the page stays as it was
  }
}
