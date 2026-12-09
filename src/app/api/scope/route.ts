import { backTo, SCOPE_COOKIE, scopeChoice } from '../../../modules/offices/colour'

// The phone's switch (Lodge, Both, Chapter) for a person of both. It keeps a display preference in a plain cookie that holds no secret and changes no record, so it needs no
// permission; the colours still come from the person's own bodies, and the cookie is read only for a person of both (modules/offices/colour.ts). Only the three words are
// kept, and the answer goes back to a place on this site. A route handler may answer with a redirect: the ban is for Server Actions.
export const dynamic = 'force-dynamic'
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null)
  const scope = scopeChoice(form?.get('scope'))
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https'
  const headers = new Headers({ location: backTo(form?.get('back')), 'cache-control': 'no-store' })
  if (scope) headers.append('set-cookie', `${SCOPE_COOKIE}=${scope}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
  return new Response(null, { status: 303, headers })
}
