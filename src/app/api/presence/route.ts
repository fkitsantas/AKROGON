import { whoIsOnline } from '../../../modules/auth/presence'
import { sameOrigin } from '../../../modules/auth/presence-rules'

// Who is online, for a signed-in session only (#115). An answer for anybody else is the same empty 401: it says nothing about why.
const HEADERS = { 'cache-control': 'no-store', 'content-type': 'application/json' }
const refuse = (status: number) => new Response('{}', { status, headers: HEADERS })
export async function GET(request: Request) {
  if (!sameOrigin(request.headers, false)) return refuse(403)
  try { return new Response(JSON.stringify(await whoIsOnline()), { headers: HEADERS }) } catch (error) {
    return refuse((error as { code?: string }).code === 'NO_SEAT' ? 403 : (error as Error).message === 'FORBIDDEN' ? 401 : 503)
  }
}
