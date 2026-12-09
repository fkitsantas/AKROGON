// One command of the restore tests, run in a process of its own so that a test can kill it. The source is TypeScript and Node 22.17
// strips types only with a flag, so the test starts this with: node --experimental-strip-types --import ./ts-hooks.mjs restore-worker.mjs '{"action":...}'
// AKROGON_SHARED names a folder with config.json. The last line printed is RESULT <json> or ERROR <json>.
import { copyFileSync, existsSync } from 'node:fs'
const { action, ...args } = JSON.parse(process.argv[2])
const src = (name) => import(new URL(`../../src/platform/${name}`, import.meta.url).href)
const say = (kind, value) => console.log(kind + ' ' + JSON.stringify(value))

try {
  if (action === 'migrate') {
    // The app itself migrates only through applyDatabaseChanges (maintenance mode, a checked backup). The tests need the database migrated, nothing else.
    const { exclusive, orm } = await src('db.ts')
    say('RESULT', await exclusive('MIGRATION_IN_PROGRESS', async () => (await (await orm()).migrator.up()).map((m) => m.name)))
  } else if (action === 'migrate-upto') { // the migrator's own `to` option, to see what it does with a name it does not know
    const { orm } = await src('db.ts')
    say('RESULT', (await (await orm()).migrator.up({ to: args.to })).map((m) => m.name))
  } else if (action === 'pending') {
    say('RESULT', await (await src('db.ts')).pendingMigrations())
  } else if (action === 'known') {
    const { knownSchema, releaseMigrations, RETIRED_TABLES } = await src('db/restore.ts')
    say('RESULT', { tables: Object.fromEntries(await knownSchema()), migrations: await releaseMigrations(), retired: RETIRED_TABLES })
  } else if (action === 'backup') {
    say('RESULT', await (await src('backup.ts')).createBackup())
  } else if (action === 'files-gate') { // the part of the pre-update gate that concerns files, on a backup made here
    const { checkBackupFiles } = await src('migration.ts'), { manifest } = await src('backup-files.ts'), { verifyBackup } = await src('verify-backup.ts')
    const found = manifest()
    const { rows } = await verifyBackup(args.file, { onLine: found.onLine })
    await checkBackupFiles(found.entries, args.file, rows)
    say('RESULT', found.entries.length)
  } else if (action === 'clear') { // the way out of a failed first installation: Akrogon's own tables only
    const { clearOwn } = await src('restore.ts')
    await clearOwn({ onProgress: async (progress) => { say('PHASE', progress); if (progress.phase === args.pauseAt) while (!existsSync(args.go)) await new Promise((r) => setTimeout(r, 20)) } })
    say('RESULT', null)
  } else if (action === 'restore') {
    const { restoreBackup } = await src('restore.ts')
    const result = await restoreBackup(args.file, {
      deadline: args.deadline,
      lockWaitSeconds: args.lockWaitSeconds,
      onProgress: async (progress) => {
        say('PHASE', progress)
        if (progress.phase === args.stallAt) await new Promise(() => {}) // the test kills this process now
        if (args.swap && progress.phase === args.swap.phase) copyFileSync(args.swap.from, args.file) // another file takes the place of the checked one
        if (progress.phase === args.pauseAt) while (!existsSync(args.go)) await new Promise((r) => setTimeout(r, 20)) // the test does something, then creates the file `go`
      },
    })
    say('RESULT', result)
  } else if (action === 'reapply') { // what the restore's finish does for people erased after the backup
    say('RESULT', await (await src('db/erasures.ts')).reapplyErasures({ kind: 'system', id: null, name: 'Akrogon', officeId: null, officeName: null }))
  } else if (action === 'cut') { // what the restore's finish does first, whatever the schema: only the sign-in is cut
    await (await src('db/erasures.ts')).cutAccess(); say('RESULT', 0)
  } else if (action === 'load') { // the engine's loader on a table of the test's own, to cover column types the release has no table for
    const { load } = await src('db/restore.ts')
    const live = new Map(Object.entries(args.live))
    await load(live, args.expected, async (insert) => { for (const [table, rows] of args.rows) await insert(table, live.get(table).map((c) => c.name), rows) }, async () => {})
    say('RESULT', null)
  } else throw new Error('unknown action')
} catch (error) {
  say('ERROR', { code: error?.code, changed: error?.changed, detail: error?.detail, message: error?.message })
  process.exitCode = 1
}
process.exit()
