// Two commands of tests/files-backup-database.test.mjs, run in a process of their own (as restore-worker.mjs, same flags and AKROGON_SHARED):
//   pages  the backup's reads of file_data, with the size of each page
//   limit  the largest file the server's max_allowed_packet allows (src/platform/db/dump-rules.ts) and the packet itself
// The last line printed is RESULT <json> or ERROR <json>.
const { action } = JSON.parse(process.argv[2])
const src = (name) => import(new URL(`../../src/platform/${name}`, import.meta.url).href)
const say = (kind, value) => console.log(kind + ' ' + JSON.stringify(value))

try {
  if (action === 'pages') {
    const { snapshot } = await src('db.ts')
    const { dumpTables } = await src('db/dump.ts')
    const pages = []
    const counts = await snapshot((read) => dumpTables(async (sql, params) => {
      const rows = await read(sql, params)
      if (/ from [`"]file_data[`"] /.test(sql)) pages.push({ rows: rows.length, chars: rows.reduce((n, row) => n + Object.values(row).reduce((m, value) => m + (typeof value === 'string' ? value.length : 0), 0), 0) })
      return rows
    }, async () => {}, Date.now() + 120_000))
    say('RESULT', { pages, counts })
  } else if (action === 'limit') {
    const { maxPacket } = await src('db/restore.ts')
    const { uploadLimit } = await src('db/dump-rules.ts')
    const packet = await maxPacket()
    say('RESULT', { packet: String(packet), limit: uploadLimit(packet) })
  } else throw new Error('unknown action')
} catch (error) {
  say('ERROR', { code: error?.code, message: error?.message })
  process.exitCode = 1
}
process.exit()
