import { Readable } from 'node:stream'
import { attachmentOf } from '../../../../../../../../modules/mailbox/drafts'
import { headerName } from '../../../../../../../../modules/mailbox/attachment-rules'
import { open } from '../../../../../../../../platform/filestore'

export const dynamic = 'force-dynamic'
const NOT_FOUND = () => new Response('Not found.\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store, private, max-age=0', 'x-content-type-options': 'nosniff', vary: 'cookie' } })

// One attached file, as a download and never shown in a page. attachmentOf checks the person, mailbox.view (as part of the draft level) and the draft's visibility on every request; every
// refusal is the same 404. The bytes are read from the file store and must match the stored size. The answer is always an attachment, nosniff, with no script and no same-origin if
// anything rendered it, and never cached.
export async function GET(_: Request, { params }: { params: Promise<{ id: string; draft: string; file: string }> }) {
  const { draft, file } = await params
  const found = await attachmentOf(draft, file).catch(() => null)
  if (!found) return NOT_FOUND()
  const opened = open(found.id)
  if (!opened || opened.size !== found.size) { opened?.stream.destroy(); return NOT_FOUND() }
  return new Response(Readable.toWeb(opened.stream) as ReadableStream, { status: 200, headers: {
    'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${headerName(found.name)}"`, 'content-length': String(found.size),
    'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store, max-age=0', vary: 'cookie', 'content-security-policy': "sandbox; default-src 'none'",
    'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', etag: `"${found.sha256}"`,
  } })
}
