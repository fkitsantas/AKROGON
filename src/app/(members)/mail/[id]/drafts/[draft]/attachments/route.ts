import { addAttachment } from '../../../../../../../modules/mailbox/drafts'
import { MAX_TOTAL } from '../../../../../../../modules/mailbox/attachment-rules'
import { sameOrigin } from '../../../../../../../modules/auth/presence-rules'

export const dynamic = 'force-dynamic'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Attaching one file from the draft page's own form (it works without JavaScript: a plain multipart form, answered by sending the browser back to the draft). Same origin only; the
// service checks the person, the level, the revision the page showed, and the kind and size of the file; this reads only the request. Whatever goes wrong, the answer is a fixed
// code in the address of the draft page, never a file name or a word of the server. A route handler may redirect; a Server Action may not.
export async function POST(request: Request, { params }: { params: Promise<{ id: string; draft: string }> }) {
  const { id, draft } = await params
  if (!UUID.test(id) || !UUID.test(draft)) return new Response('Not found.\n', { status: 404, headers: { 'cache-control': 'no-store' } })
  const back = (problem?: string) => new Response(null, { status: 303, headers: { location: `/mail/${id}/drafts/${draft}${problem ? `?problem=${problem}` : ''}#files`, 'cache-control': 'no-store, private' } })
  if (!sameOrigin(request.headers, true)) return new Response('Forbidden.\n', { status: 403, headers: { 'cache-control': 'no-store' } })
  const length = Number(request.headers.get('content-length'))
  if (!Number.isFinite(length) || length <= 0 || length > MAX_TOTAL + 64 * 1024) return back('TOO_BIG')
  try {
    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return back('BAD_INPUT')
    await addAttachment(draft, form.get('revision'), file.name, new Uint8Array(await file.arrayBuffer()))
    return back()
  } catch (error) {
    const code = (error as { code?: string }).code
    return back(['FORBIDDEN', 'NOT_FOUND', 'BAD_INPUT', 'BAD_TYPE', 'TOO_BIG', 'TOO_MANY', 'CHANGED', 'ARCHIVED'].includes(code ?? '') ? code : 'FAILED')
  }
}
