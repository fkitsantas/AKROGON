// Route handler: GET /me/export downloads the signed-in person's own data as JSON.

import { sameOrigin } from '../../../../modules/auth/presence-rules'
import { exportOwnData } from '../../../../modules/members/personal'

// The signed-in person's own data as a file, nobody else's: the service takes the person from the session and wants a sign-in from the last 15 minutes. An answer for anybody who may not
// is an empty one, with the status only (401 not signed in or not linked to a record, 403 sign in again): it says nothing more.
const HEADERS = { 'cache-control': 'no-store' }
/** Same-origin only. The service takes the person from the session and needs a sign-in from the last 15 minutes; failures are a bare status. */
export async function GET(request: Request) {
  if (!sameOrigin(request.headers, false)) return new Response(null, { status: 403, headers: HEADERS })
  try {
    const data = await exportOwnData()
    return new Response(JSON.stringify(data, null, 2), { headers: { ...HEADERS, 'content-type': 'application/json', 'content-disposition': 'attachment; filename="my-data.json"' } })
  } catch (error) {
    const code = (error as { code?: string }).code
    return new Response(null, { status: code === 'SIGN_IN_AGAIN' ? 403 : code === 'NOT_FOUND' || (error as Error).message === 'FORBIDDEN' ? 401 : 503, headers: HEADERS })
  }
}
