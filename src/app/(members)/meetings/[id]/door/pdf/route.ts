import { sameOrigin } from '../../../../../../modules/auth/presence-rules'
import { doorPdfOf } from '../../../../../../modules/meetings/door'

// The door sheet as a PDF, made now and not kept. An answer for anybody who may not is an empty one with the status only.
const HEADERS = { 'cache-control': 'no-store' }
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request.headers, false)) return new Response(null, { status: 403, headers: HEADERS })
  const { id } = await params
  try {
    const bytes = await doorPdfOf(id)
    return new Response(new Uint8Array(bytes), { headers: { ...HEADERS, 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="door-sheet.pdf"' } })
  } catch (error) {
    const code = (error as { code?: string }).code
    return new Response(null, { status: code === 'NOT_FOUND' || code === 'CLOSED' ? 404 : (error as Error).message === 'FORBIDDEN' ? 403 : 503, headers: HEADERS })
  }
}
