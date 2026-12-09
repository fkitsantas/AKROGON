import { uploadParts } from '../../../../modules/files/uploads'
import { sameOrigin } from '../../../../modules/auth/presence-rules'
import { fail, json } from '../../json'

export const dynamic = 'force-dynamic'

// Which parts of an upload are in, so that a client can go on after a pause, a closed page or a lost connection. The officer's own upload only.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request.headers, false)) return json(403, 'FORBIDDEN')
  try { return json(200, 'OK', await uploadParts((await params).id)) } catch (error) { return json(...fail(error)) }
}
