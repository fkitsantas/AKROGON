// node scripts/verify-bundle.mjs <backup.tar>: checks a whole-backup download (Backups page, "Download everything") with Node alone.
// Every entry present and in order, sizes, header checksums, the closing blocks, and the sha256 of each file against the rows of the `files` table inside the dump.
// Not part of the release (scripts are not shipped): it is for the person who keeps the copy, from this repository.
// Needs only Node and the tar file. It makes no network call, changes nothing, and prints only a one-line verdict or the list of problems found.
import { createHash } from 'node:crypto'
import { closeSync, createReadStream, fstatSync, openSync, readSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createGunzip } from 'node:zlib'

const BLOCK = 512
const TOP = 'akrogon-backup/'

export async function verifyBundle(file) {
  const problems = []
  const fd = openSync(file, 'r')
  try {
    const total = fstatSync(fd).size
    const entries = []
    for (let at = 0; ; ) {
      if (at + BLOCK > total) { problems.push('The tar ends before its closing blocks'); break }
      const h = Buffer.alloc(BLOCK); readSync(fd, h, 0, BLOCK, at)
      if (h.every((b) => b === 0)) {
        const next = Buffer.alloc(BLOCK)
        if (at + 2 * BLOCK !== total || readSync(fd, next, 0, BLOCK, at + BLOCK) !== BLOCK || !next.every((b) => b === 0)) problems.push('The closing blocks are not two zero blocks at the very end')
        break
      }
      const name = h.toString('latin1', 0, 100).replace(/\0.*$/, '')
      const size = parseInt(h.toString('latin1', 124, 135), 8)
      const sum = h.reduce((s, b, i) => s + (i >= 148 && i < 156 ? 32 : b), 0)
      if (sum !== parseInt(h.toString('latin1', 148, 154), 8)) { problems.push(`${name}: the header is damaged`); break }
      entries.push({ name, size, at: at + BLOCK })
      at += BLOCK + size + (BLOCK - (size % BLOCK)) % BLOCK
      if (at > total) { problems.push(`${name}: the tar ends inside this entry`); break }
    }
    const [dump, ...files] = entries
    if (!dump || !dump.name.startsWith(TOP) || !dump.name.endsWith('.ndjson.gz') || dump.name.includes('/', TOP.length)) { problems.push('The first entry is not the database dump'); return problems }
    if (files.some((f, i) => !f.name.startsWith(TOP + 'files/') || (i && files[i - 1].name >= f.name))) problems.push('The files are not all under files/ in sorted order')

    // The live rows of `files`, from the dump's own lines (the same layout platform/backup-files.ts reads).
    const rows = new Map(); let columns = null
    const lines = createInterface({ input: createReadStream(file, { start: dump.at, end: dump.at + dump.size - 1 }).pipe(createGunzip()), crlfDelay: Infinity })
    for await (const text of lines) {
      if (text[0] === '{') {
        const head = JSON.parse(text)
        columns = head.table === 'files' ? ['id', 'size', 'sha256', 'removed_at'].map((n) => head.columns.findIndex((c) => c.name === n)) : null
        if (columns?.some((i) => i < 0)) { problems.push('The dump has a files table without the columns this check needs'); return problems }
      } else if (columns) {
        const row = JSON.parse(text)
        if (row[columns[3]] === null) rows.set(row[columns[0]], { size: Number(row[columns[1]]), sha256: String(row[columns[2]]).toLowerCase() })
      }
    }
    const held = new Map(files.map((f) => [f.name.slice(TOP.length + 6), f]))
    for (const [id, row] of rows) {
      const f = held.get(id)
      if (!f) { problems.push(`${id}: in the dump, missing from the tar`); continue }
      if (f.size !== row.size) { problems.push(`${id}: ${f.size} bytes, the dump says ${row.size}`); continue }
      const hash = createHash('sha256')
      if (f.size) for await (const chunk of createReadStream(file, { start: f.at, end: f.at + f.size - 1 })) hash.update(chunk)
      if (hash.digest('hex') !== row.sha256) problems.push(`${id}: the bytes do not match the dump's sha256`)
    }
    for (const id of held.keys()) if (!rows.has(id)) problems.push(`${id}: in the tar, not a live file of the dump`)
  } finally { closeSync(fd) }
  return problems
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!process.argv[2]) { console.error('Usage: node scripts/verify-bundle.mjs <backup.tar>'); process.exit(2) }
  const problems = await verifyBundle(process.argv[2])
  if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
  console.log('The backup is complete: every file is there and matches the dump.')
}
