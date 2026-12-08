import { Readable } from 'node:stream'
import { downloadPinnedBackup } from '../../../../modules/maintenance/service'

// Under /maintenance, so the cookie's Path covers it. Only the backup the maintenance file names, and only with the maintenance code's session.
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  let file
  try { file = await downloadPinnedBackup(name) } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return Response.json({ error: 'forbidden' }, { status: 403 })
    throw error
  }
  if (!file) return Response.json({ error: 'not found' }, { status: 404 })
  return new Response(Readable.toWeb(file.stream) as ReadableStream, { headers: {
    'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff',
  } })
}
export const dynamic = 'force-dynamic'
