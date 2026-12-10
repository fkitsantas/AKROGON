// Server only. Makes, lists and opens backups in shared/backups: a gzip of newline-delimited JSON plus a folder of hard links to the lodge's files. Callers check permission.
// Making one holds the migration lock (db.ts exclusive), so a backup and a migration never overlap.
import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, closeSync, existsSync, constants, createReadStream, createWriteStream, fstatSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { etagOf, plan, totalSize } from './backup-bundle'
import { filesFolder, heldBytes, linkInto, manifest } from './backup-files'
import { backupsFolder } from './config'
import { exclusive, snapshot } from './db'
import { dumpTables } from './db/dump'
import { pinned } from './maintenance'
import { verifyBackup } from './verify-backup'

// The format (docs/deployment-strategy.md, "Backup and recovery"): gzip of newline-delimited JSON. A header line, then per table a
// line naming it and its columns followed by one line per row, then a trailer with the row counts and the sha256 of every line before it.
/** Time allowed for a backup made by a request. */
export const LIMIT_MS = 25_000 // shared hosts stop a request soon after this, and the whole backup, checking included, must fit
/** Time allowed for the backup that an update waits on. */
export const UPDATE_LIMIT_MS = 10 * 60_000 // an update may take longer: the site is closed, the work is visible on the maintenance page, and a cut-off ends in a state a person can leave
const version = () => process.env.AKROGON_VERSION ?? '0.0.0'
const MIN_FREE_BYTES = 50 * 2 ** 20
const NAME = /^akrogon-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-([0-9A-Za-z.+-]+)\.ndjson\.gz$/
const LEFTOVER = /^\.akrogon-backup-[0-9a-f-]+\.tmp(\.files\.tmp)?$/ // the dump, or the folder of links beside it, of a backup that never finished
const failure = (code: string) => Object.assign(new Error(code), { code })
const folder = backupsFolder
const files = () => { try { return readdirSync(folder()).filter((name) => NAME.test(name)).sort().reverse() } catch { return [] } }

// Only names and sizes: a backup is checked once, when it is made.
/** The backups that exist, newest first. */
export function listBackups() {
  return files().map((name) => {
    const [, y, mo, d, h, mi, s, ms, version] = NAME.exec(name)!
    return { name, version: version!, at: `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`, bytes: statSync(path.join(folder(), name)).size, heldBytes: heldBytes(path.join(folder(), filesFolder(name))), bundleBytes: bundleOf(name)?.total ?? 0 }
  })
}

// The file is opened here, before anything is answered, and links are not followed, so a file removed or swapped
// after the listing gives "not found" and not a broken download.
/** Opens a backup file for download, or null if the name is not one of ours or the file is not a plain file. */
export function openBackup(name: string) {
  if (!NAME.test(name)) return null
  try {
    const fd = openSync(path.join(folder(), name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    if (!fstatSync(fd).isFile()) { closeSync(fd); return null }
    return { stream: createReadStream('', { fd }) }
  } catch { return null }
}

// What the one-tar download of a backup holds, or null for a backup that is not there (no .gz, or no folder of links). Listed again on every request, so a ranged request
// whose total changed has another etag and is answered in full.
/** The one-tar download of a backup (see backup-bundle.ts), or null if it is not complete. */
export function bundleOf(name: string) {
  if (!NAME.test(name)) return null
  try {
    const entries = plan(path.join(folder(), name), path.join(folder(), filesFolder(name)))
    const total = totalSize(entries)
    return { entries, total, etag: etagOf(name, total) }
  } catch { return null }
}

// The file path of a backup that exists, for checking it again. Null for a name that is not one of ours.
/** The path of a backup, or null for a name that is not one of ours. */
export const backupPath = (name: string) => NAME.test(name) ? path.join(folder(), name) : null

// A backup exists only if its .gz does: the folder of links is renamed into place first and the .gz last, and the .gz goes first when a backup is removed.
const drop = (name: string) => { rmSync(path.join(folder(), name), { force: true }); rmSync(path.join(folder(), filesFolder(name)), { recursive: true, force: true }) }

/** Makes a checked backup and returns its name. Takes the lock (BUSY); refuses DISK_FULL, NO_LINKS and the codes of verifyBackup and linkInto. Keeps one backup besides the pinned ones. */
export async function createBackup(limitMs = LIMIT_MS): Promise<string> {
  const deadline = Date.now() + limitMs
  const name = `akrogon-${new Date().toISOString().replace(/[-:]/g, '').replace('.', '')}-${version()}.ndjson.gz`
  mkdirSync(folder(), { recursive: true, mode: 0o700 })
  chmodSync(folder(), 0o700)
  const temporary = path.join(folder(), `.akrogon-backup-${randomUUID()}.tmp`)
  // Holding the lock means no other backup is writing, so every temporary file here belongs to a process that died.
  await exclusive('BUSY', async (run) => {
    for (const leftover of readdirSync(folder())) {
      const dead = leftover.endsWith('.files') && NAME.test(leftover.slice(0, -6)) && !existsSync(path.join(folder(), leftover.slice(0, -6))) // renamed into place, then the process died before the .gz
      if (LEFTOVER.test(leftover) || dead) rmSync(path.join(folder(), leftover), { recursive: true, force: true })
    }
    // Only the database part is checked: the files are links, which take no space. Whether the disk can link is known when the first link is made.
    const { bavail, bsize } = statfsSync(folder())
    const [newest] = files()
    if (bavail * bsize < Math.max(MIN_FREE_BYTES, 3 * (newest ? statSync(path.join(folder(), newest)).size : 0))) throw failure('DISK_FULL')

    const gzip = createGzip({ level: 1 }), hash = createHash('sha256')
    const finished = pipeline(gzip, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
    finished.catch(() => {})
    const write = async (text: string) => { hash.update(text); if (!gzip.write(text)) await Promise.race([once(gzip, 'drain'), finished]) }
    const links = `${temporary}.files.tmp`, linked = path.join(folder(), filesFolder(name))
    try {
      const rows = await snapshot((read) => dumpTables(read, write, deadline))
      const sha256 = hash.copy().digest('hex')
      await write(JSON.stringify({ trailer: { rows, sha256 } }) + '\n')
      gzip.end()
      await finished
      const fd = openSync(temporary, 'r'); try { fsyncSync(fd) } finally { closeSync(fd) }
      const found = manifest() // the live files of the checked dump, each of which must be in the backup
      await verifyBackup(temporary, { deadline, onLine: found.onLine })
      if (found.entries.length) linkInto(found.entries, links, deadline)
      await run('select 1') // fails if the connection holding the lock was lost: then a migration may have run meanwhile
      if (found.entries.length) renameSync(links, linked)
      renameSync(temporary, path.join(folder(), name)) // last: the backup exists from here
    } catch (error) {
      gzip.destroy()
      rmSync(temporary, { force: true })
      rmSync(links, { recursive: true, force: true })
      if (!existsSync(path.join(folder(), name))) rmSync(linked, { recursive: true, force: true })
      const { code } = error as { code?: string }
      throw code === 'ENOSPC' || code === 'EDQUOT' ? failure('DISK_FULL') : error
    }
  })
  // The backup an update or a failed migration waits on is pinned, so it is never the one that goes.
  const keep = pinned()
  for (const old of files().filter((file) => !keep.includes(file)).slice(1)) drop(old) // one backup is kept: the new one replaces the old only now that it is checked, like the two slots of a deploy
  return name
}
