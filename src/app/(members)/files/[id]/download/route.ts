// Route handler: GET /files/<id>/download streams a file the person may open, with Range support.

import { Readable } from 'node:stream'
import { open } from '../../../../../platform/filestore'
import { openFile } from '../../../../../modules/files/access'
import { NOT_FOUND, plan } from '../../../../../modules/files/download'

export const dynamic = 'force-dynamic'

// One check on every request, in openFile, before the Range header is looked at, so every refusal is the same 404. The bytes then stream from disk in 256 KiB pieces
// (never the whole file in memory) and the read stops when the client goes. Nothing is logged. Apache with Passenger may still buffer the response (measured on the host).
/** Streams the file. Every refusal, whatever the reason, is the same 404. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const file = await openFile((await params).id)
  if (!file) return NOT_FOUND()
  const { status, headers, range } = plan(file, request.headers)
  if (status === 416) return new Response(null, { status, headers })
  let opened
  try { opened = open(file.id, range ?? undefined) } catch { return NOT_FOUND() }
  if (!opened) return NOT_FOUND()
  const stop = () => opened.stream.destroy()
  if (request.signal.aborted) stop(); else request.signal.addEventListener('abort', stop, { once: true })
  return new Response(Readable.toWeb(opened.stream) as ReadableStream, { status, headers })
}
