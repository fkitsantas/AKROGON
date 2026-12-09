import { Readable } from 'node:stream'
import { bundleStream, parseRange } from '../../../../../platform/backup-bundle'
import { forbidden } from '../../../../../modules/pilot/access'
import { downloadBundle } from '../../../../../modules/pilot/backups'

// The whole backup (database and files) as one tar, streamed. Permission and the audit entry come first; the Range header is read only after them.
export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  let bundle
  try { bundle = await downloadBundle(name) } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return forbidden()
    throw error
  }
  if (!bundle) return Response.json({ error: 'not found' }, { status: 404 })
  const headers: Record<string, string> = {
    'content-type': 'application/x-tar', 'content-disposition': `attachment; filename="${name.replace(/\.ndjson\.gz$/, '')}.tar"`,
    'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', etag: bundle.etag,
  }
  const range = parseRange(request.headers.get('range'), request.headers.get('if-range'), bundle.total, bundle.etag)
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${bundle.total}` } })
  const [start, end] = range ? [range.start, range.end] : [0, bundle.total - 1]
  if (range) headers['content-range'] = `bytes ${start}-${end}/${bundle.total}`
  headers['x-akrogon-length'] = String(end - start + 1) // becomes Content-Length in src/instrumentation.ts: Next drops that header itself
  return new Response(Readable.toWeb(bundleStream(bundle.entries, start, end)) as ReadableStream, { status: range ? 206 : 200, headers })
}
