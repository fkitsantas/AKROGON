// Checks a backup file (the format is in docs/deployment-strategy.md). It imports only Node built-ins and has no `server-only`,
// so tests can run it directly, and a later restore can use it on an uploaded file.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream'
import { createGunzip } from 'node:zlib'

const failure = (code: string) => Object.assign(new Error(code), { code })
/** The longest line a backup may hold, in characters. */
export const MAX_LINE = 16 * 2 ** 20 // characters, also in a row a restore has to send to the server in one piece; a damaged file cannot make the check hold more than this

/** The first line of a backup. */
export type Header = { format: number; version: string; database: string; migrations: string[]; createdAt: string }
/** Checks a backup file end to end and returns its header facts, the row count of each table and the sha256 of the body. Throws BAD_BACKUP or TOO_SLOW. */
// Reads the file as a stream and checks all of it: header, structure, row counts and the hash in the trailer.
// The hash finds damage, not deliberate changes: whoever can change the file can change the hash too.
//
// onLine, if given, is awaited for every line before the trailer, in order, with its number (0 is the header). It runs before the hash is
// known, so a caller that acts on lines must be able to undo that when this function throws at the end. Whatever it throws comes out
// unchanged; every other fault is BAD_BACKUP (or TOO_SLOW).
export async function verifyBackup(file: string, { maxLine = MAX_LINE, deadline = Infinity, onLine }: { maxLine?: number; deadline?: number; onLine?: (line: string, index: number) => void | Promise<void> } = {}): Promise<{ version: string; createdAt: string; database: string; migrations: string[]; sha256: string; rows: Record<string, number> }> {
  const hash = createHash('sha256'), rows: Record<string, number> = {}
  let header: Header | undefined, table: string | undefined, own: unknown
  let line = '', previous: string | undefined, seen = 0, sha256 = ''
  const take = async (current: string) => { // a line is hashed only once the next one has arrived, because the last one is the trailer
    if (current.length > maxLine) throw failure('BAD_BACKUP')
    if (seen === 0) header = JSON.parse(current)
    if (previous !== undefined) {
      if (onLine) try { await onLine(previous, seen - 1) } catch (error) { throw (own = error) }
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
      for (const part of parts) await take(part)
      if (line.length > maxLine) throw failure('BAD_BACKUP')
    }
    const trailer = previous === undefined ? undefined : (JSON.parse(previous).trailer as { rows: Record<string, number>; sha256: string } | undefined)
    if (line !== '' || header?.format !== 1 || typeof header.database !== 'string' || !Array.isArray(header.migrations) || header.migrations.some((name) => typeof name !== 'string') || !trailer || trailer.sha256 !== (sha256 = hash.digest('hex')) || JSON.stringify(trailer.rows) !== JSON.stringify(rows)) throw failure('BAD_BACKUP')
  } catch (error) { throw error === own || (error as { code?: string }).code === 'TOO_SLOW' ? error : failure('BAD_BACKUP') }
  return { version: header!.version, createdAt: header!.createdAt, database: header!.database, migrations: header!.migrations, sha256, rows }
}
