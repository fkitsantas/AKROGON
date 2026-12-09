import { leave } from '../../../../modules/auth/presence'
import { sameOrigin } from '../../../../modules/auth/presence-rules'

// The beacon of a page that is closing (navigator.sendBeacon, so a POST). It clears this session's contact and nothing else; a post from another site is refused.
const HEADERS = { 'cache-control': 'no-store' }
export async function POST(request: Request) {
  if (!sameOrigin(request.headers, true)) return new Response(null, { status: 403, headers: HEADERS })
  try { await leave(); return new Response(null, { status: 204, headers: HEADERS }) } catch (error) {
    return new Response(null, { status: (error as Error).message === 'FORBIDDEN' ? 401 : 503, headers: HEADERS })
  }
}
