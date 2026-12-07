import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, closeSync, createReadStream, createWriteStream, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pipeline as callbackPipeline } from 'node:stream'
import { createGunzip, createGzip } from 'node:zlib'
import { shared } from './config'
import { exclusive } from './db'
import { dumpTables } from './db/dump'
import { currentVersion } from './updates'

// The format (docs/deployment-strategy.md, "Backup and recovery"): gzip of newline-delimited JSON. A header line, then per table a
// line naming it and its columns followed by one line per row, then a trailer with the row counts and the sha256 of every line before it.
const KEEP = 3
const SECONDS = 25 // shared hosts stop requests soon after this
const NAME = /^akrogon-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-([0-9A-Za-z.+-]+)\.ndjson\.gz$/
const LEFTOVER = /^\.akrogon-backup-[0-9a-f-]+\.tmp$/
const failure = (code: string) => Object.assign(new Error(code), { code })
const folder = () => path.join(shared(), 'backups')
const files = () => { try { return readdirSync(folder()).filter((name) => NAME.test(name)).sort().reverse() } catch { return [] } }

// Reads a backup as a stream and checks the whole of it. Used before a backup is kept, and for every file listed.
export async function verifyBackup(file: string): Promise<{ version: string; createdAt: string; rows: Record<string, number> }> {
  const hash = createHash('sha256'), rows: Record<string, number> = {}
  let header: { format: number; version: string; createdAt: string } | undefined, table: string | undefined
  let line = '', previous: string | undefined, seen = 0
  const take = (current: string) => { // a line is hashed only once the next one has arrived, because the last one is the trailer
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
    const input = callbackPipeline(createReadStream(file), createGunzip(), () => {}).setEncoding('utf8')
    for await (const chunk of input) {
      const parts = (line + chunk).split('\n')
      line = parts.pop()!
      for (const part of parts) take(part)
    }
    const trailer = previous === undefined ? undefined : (JSON.parse(previous).trailer as { rows: Record<string, number>; sha256: string } | undefined)
    if (line !== '' || header?.format !== 1 || !trailer || trailer.sha256 !== hash.digest('hex') || JSON.stringify(trailer.rows) !== JSON.stringify(rows)) throw failure('BAD_BACKUP')
  } catch { throw failure('BAD_BACKUP') }
  return { version: header!.version, createdAt: header!.createdAt, rows }
}

export async function listBackups() {
  return Promise.all(files().map(async (name) => {
    const [, y, mo, d, h, mi, s, ms, version] = NAME.exec(name)!
    return {
      name, version: version!, at: `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`, bytes: statSync(path.join(folder(), name)).size,
      ok: await verifyBackup(path.join(folder(), name)).then(() => true, () => false),
    }
  }))
}

export function openBackup(name: string) {
  if (!files().includes(name)) return null // the folder listing is the only way in, so no name can reach another file
  const file = path.join(folder(), name)
  return { stream: createReadStream(file) }
}

export async function createBackup(): Promise<string> {
  const deadline = Date.now() + SECONDS * 1000
  const now = new Date()
  const name = `akrogon-${now.toISOString().replace(/[-:]/g, '').replace('.', '')}-${currentVersion()}.ndjson.gz`
  mkdirSync(folder(), { recursive: true, mode: 0o700 })
  chmodSync(folder(), 0o700)
  const temporary = path.join(folder(), `.akrogon-backup-${randomUUID()}.tmp`)
  // Holding the lock means no other backup is writing, so every temporary file here belongs to a process that died.
  await exclusive('BUSY', async (run) => {
    for (const leftover of readdirSync(folder())) if (LEFTOVER.test(leftover)) rmSync(path.join(folder(), leftover), { force: true })
    const { bavail, bsize } = statfsSync(folder())
    if (bavail * bsize < Math.max(50 * 2 ** 20, 3 * newestSize())) throw failure('DISK_FULL')

    const gzip = createGzip({ level: 1 }), hash = createHash('sha256')
    const finished = pipeline(gzip, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
    finished.catch(() => {})
    const write = async (text: string) => { hash.update(text); if (!gzip.write(text)) await Promise.race([once(gzip, 'drain'), finished]) }
    try {
      const rows = await dumpTables(run, write, deadline)
      const sha256 = hash.copy().digest('hex')
      await write(JSON.stringify({ trailer: { rows, sha256 } }) + '\n')
      gzip.end()
      await finished
      const fd = openSync(temporary, 'r'); try { fsyncSync(fd) } finally { closeSync(fd) }
      await verifyBackup(temporary)
      renameSync(temporary, path.join(folder(), name))
    } catch (error) {
      gzip.destroy()
      rmSync(temporary, { force: true })
      const { code } = error as { code?: string }
      throw code === 'ENOSPC' || code === 'EDQUOT' ? failure('DISK_FULL') : error
    }
  }, true)
  for (const old of files().slice(KEEP)) rmSync(path.join(folder(), old), { force: true }) // only now that the new one is checked
  return name
}
const newestSize = () => { const [newest] = files(); return newest ? statSync(path.join(folder(), newest)).size : 0 }
