import { openFile } from '../../../../modules/files/access'
import { downloadHeaders, NOT_FOUND } from '../../../../modules/files/download'

export const dynamic = 'force-dynamic'

// One check on every request, in openFile; every failure is the same 404. The bytes are one body (Apache with Passenger buffers anyway). Nothing is logged.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const file = await openFile((await params).id)
  if (!file) return NOT_FOUND()
  return new Response(new Uint8Array(file.data), { headers: downloadHeaders(file.name, file.data.byteLength) })
}
