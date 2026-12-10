// One backup file as a download. downloadBackup checks `backups.manage` and writes the audit entry before any byte is sent; FORBIDDEN is answered with 403.
import { Readable } from 'node:stream'
import { forbidden } from '../../../../modules/pilot/access'
import { downloadBackup } from '../../../../modules/pilot/backups'

export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  let file
  try { file = await downloadBackup(name) } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return forbidden()
    throw error
  }
  if (!file) return Response.json({ error: 'not found' }, { status: 404 })
  return new Response(Readable.toWeb(file.stream) as ReadableStream, { headers: {
    'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff',
  } })
}
