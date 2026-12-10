// Route handler: PUT /files/uploads/<id>/parts/<n> receives one part of an upload.

import { PART_NUMBER } from '../../../../../../../modules/files/upload-rules'
import { receivePart } from '../../../../../../../modules/files/uploads'
import { sameOrigin } from '../../../../../../../modules/auth/presence-rules'
import { fail, json } from '../../../../json'

export const dynamic = 'force-dynamic'

// One part of an upload (modules/files/uploads.ts decides everything; this only reads the request). A signed-in session, the same origin and a header a plain form cannot send (so a page of
// another site cannot make the browser do it); the permission and the degree are checked again on every part. The length must be exactly the part's and the sha256 must match what arrived.
/** Receives one part. Answers with a status and a code only. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params
  if (!sameOrigin(request.headers, true) || request.headers.get('x-akrogon-upload') !== '1') return json(403, 'FORBIDDEN')
  if (!PART_NUMBER.test(n)) return json(400, 'BAD_PART')
  const length = request.headers.get('content-length')
  try {
    await receivePart(id, Number(n), request.body as AsyncIterable<Uint8Array> | null, { length: length !== null && /^\d{1,10}$/.test(length) ? Number(length) : null, sha256: request.headers.get('x-part-sha256') })
    return json(200, 'OK')
  } catch (error) { return json(...fail(error)) }
}
