import 'server-only'
import { createHash } from 'node:crypto'
import { open } from '../../platform/filestore'
import type { Attached } from './attachment-rules'

// The bytes of a draft's attachments, read from the file store for sending (send.ts) and for the copy in the Sent folder (sent-copy.ts). Each file must still be exactly what was
// approved: the same size and the same SHA-256 as in the approved content. A file that is missing or different gives null, and the caller holds the mail; nothing is sent with
// other bytes than the approver was shown. At most 10 MB in all (attachment-rules.ts), so reading them into memory for one send is fine.
export async function readAttached(files: readonly Attached[]): Promise<{ filename: string; content: Buffer; contentType: string }[] | null> {
  const out: { filename: string; content: Buffer; contentType: string }[] = []
  for (const f of files) {
    const opened = open(f.id)
    if (!opened || opened.size !== f.size) { opened?.stream.destroy(); return null }
    const chunks: Buffer[] = []
    try { for await (const chunk of opened.stream) chunks.push(Buffer.from(chunk)) } catch { return null }
    const content = Buffer.concat(chunks)
    if (content.length !== f.size || createHash('sha256').update(content).digest('hex') !== f.sha256) return null
    out.push({ filename: f.name, content, contentType: f.type })
  }
  return out
}
