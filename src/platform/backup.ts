import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, closeSync, constants, createReadStream, createWriteStream, fstatSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { shared } from './config'
import { exclusive, snapshot } from './db'
import { dumpTables } from './db/dump'
import { currentVersion } from './updates'
import { verifyBackup } from './verify-backup'

// The format (docs/deployment-strategy.md, "Backup and recovery"): gzip of newline-delimited JSON. A header line, then per table a
// line naming it and its columns followed by one line per row, then a trailer with the row counts and the sha256 of every line before it.
const KEEP = 3
const LIMIT_MS = 25_000 // shared hosts stop a request soon after this, and the whole backup, checking included, must fit
const MIN_FREE_BYTES = 50 * 2 ** 20
const NAME = /^akrogon-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-([0-9A-Za-z.+-]+)\.ndjson\.gz$/
const LEFTOVER = /^\.akrogon-backup-[0-9a-f-]+\.tmp$/
const failure = (code: string) => Object.assign(new Error(code), { code })
const folder = () => path.join(shared(), 'backups')
const files = () => { try { return readdirSync(folder()).filter((name) => NAME.test(name)).sort().reverse() } catch { return [] } }

// Only names and sizes: a backup is checked once, when it is made.
export function listBackups() {
  return files().map((name) => {
    const [, y, mo, d, h, mi, s, ms, version] = NAME.exec(name)!
    return { name, version: version!, at: `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`, bytes: statSync(path.join(folder(), name)).size }
  })
}

// The file is opened here, before anything is answered, and links are not followed, so a file removed or swapped
// after the listing gives "not found" and not a broken download.
export function openBackup(name: string) {
  if (!NAME.test(name)) return null
  try {
    const fd = openSync(path.join(folder(), name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    if (!fstatSync(fd).isFile()) { closeSync(fd); return null }
    return { stream: createReadStream('', { fd }) }
  } catch { return null }
}

export async function createBackup(): Promise<string> {
  const deadline = Date.now() + LIMIT_MS
  const name = `akrogon-${new Date().toISOString().replace(/[-:]/g, '').replace('.', '')}-${currentVersion()}.ndjson.gz`
  mkdirSync(folder(), { recursive: true, mode: 0o700 })
  chmodSync(folder(), 0o700)
  const temporary = path.join(folder(), `.akrogon-backup-${randomUUID()}.tmp`)
  // Holding the lock means no other backup is writing, so every temporary file here belongs to a process that died.
  await exclusive('BUSY', async (run) => {
    for (const leftover of readdirSync(folder())) if (LEFTOVER.test(leftover)) rmSync(path.join(folder(), leftover), { force: true })
    const { bavail, bsize } = statfsSync(folder())
    const [newest] = files()
    if (bavail * bsize < Math.max(MIN_FREE_BYTES, 3 * (newest ? statSync(path.join(folder(), newest)).size : 0))) throw failure('DISK_FULL')

    const gzip = createGzip({ level: 1 }), hash = createHash('sha256')
    const finished = pipeline(gzip, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
    finished.catch(() => {})
    const write = async (text: string) => { hash.update(text); if (!gzip.write(text)) await Promise.race([once(gzip, 'drain'), finished]) }
    try {
      const rows = await snapshot((read) => dumpTables(read, write, deadline))
      const sha256 = hash.copy().digest('hex')
      await write(JSON.stringify({ trailer: { rows, sha256 } }) + '\n')
      gzip.end()
      await finished
      const fd = openSync(temporary, 'r'); try { fsyncSync(fd) } finally { closeSync(fd) }
      await verifyBackup(temporary, { deadline })
      await run('select 1') // fails if the connection holding the lock was lost: then a migration may have run meanwhile
      renameSync(temporary, path.join(folder(), name))
    } catch (error) {
      gzip.destroy()
      rmSync(temporary, { force: true })
      const { code } = error as { code?: string }
      throw code === 'ENOSPC' || code === 'EDQUOT' ? failure('DISK_FULL') : error
    }
  })
  for (const old of files().slice(KEEP)) rmSync(path.join(folder(), old), { force: true }) // only now that the new one is checked
  return name
}
