// Checks a backup file (the format is in docs/deployment-strategy.md). It imports only Node built-ins and has no `server-only`,
// so tests can run it directly, and a later restore can use it on an uploaded file.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream'
import { createGunzip } from 'node:zlib'

const failure = (code: string) => Object.assign(new Error(code), { code })
export const MAX_LINE = 64 * 2 ** 20 // characters; a damaged file cannot make the check hold more than this

// Reads the file as a stream and checks all of it: header, structure, row counts and the hash in the trailer.
// The hash finds damage, not deliberate changes: whoever can change the file can change the hash too.
export async function verifyBackup(file: string, { maxLine = MAX_LINE, deadline = Infinity } = {}): Promise<{ version: string; createdAt: string; rows: Record<string, number> }> {
  const hash = createHash('sha256'), rows: Record<string, number> = {}
  let header: { format: number; version: string; createdAt: string } | undefined, table: string | undefined
  let line = '', previous: string | undefined, seen = 0
  const take = (current: string) => { // a line is hashed only once the next one has arrived, because the last one is the trailer
    if (current.length > maxLine) throw failure('BAD_BACKUP')
    if (seen === 0) header = JSON.parse(current)
    if (previous !== undefined) {
      hash.update(previous + '\n')
      if (seen >= 2) { // the first line is the header; the others are a table or a row
        if (previous[0] === '{') rows[(table = JSON.parse(previous).table as string)] = 0
        else if (table === undefined) throw failure('BAD_BACKUP')
        else rows[table]!++
      }
    }
    previous = current
    seen++
  }
  try {
    const input = pipeline(createReadStream(file), createGunzip(), () => {}).setEncoding('utf8')
    for await (const chunk of input) {
      if (Date.now() > deadline) throw failure('TOO_SLOW')
      const parts = (line + chunk).split('\n')
      line = parts.pop()!
      for (const part of parts) take(part)
      if (line.length > maxLine) throw failure('BAD_BACKUP')
    }
    const trailer = previous === undefined ? undefined : (JSON.parse(previous).trailer as { rows: Record<string, number>; sha256: string } | undefined)
    if (line !== '' || header?.format !== 1 || !trailer || trailer.sha256 !== hash.digest('hex') || JSON.stringify(trailer.rows) !== JSON.stringify(rows)) throw failure('BAD_BACKUP')
  } catch (error) { throw (error as { code?: string }).code === 'TOO_SLOW' ? error : failure('BAD_BACKUP') }
  return { version: header!.version, createdAt: header!.createdAt, rows }
}
