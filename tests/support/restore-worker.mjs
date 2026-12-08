// One command of the restore tests, run in a process of its own so that a test can kill it. The source is TypeScript and Node 22.17
// strips types only with a flag, so the test starts this with: node --experimental-strip-types --import ./ts-hooks.mjs restore-worker.mjs '{"action":...}'
// AKROGON_SHARED names a folder with config.json. The last line printed is RESULT <json> or ERROR <json>.
const { action, ...args } = JSON.parse(process.argv[2])
const src = (name) => import(new URL(`../../src/platform/${name}`, import.meta.url).href)
const say = (kind, value) => console.log(kind + ' ' + JSON.stringify(value))

try {
  if (action === 'migrate') {
    const { migrate } = await src('db.ts')
    say('RESULT', await migrate())
  } else if (action === 'migrate-to') { // only the first `count` migrations: a database as an older release left it
    const { orm } = await src('db.ts'), { releaseMigrations } = await src('db/restore.ts')
    await (await orm()).migrator.up((await releaseMigrations()).slice(0, args.count))
    say('RESULT', null)
  } else if (action === 'pending') {
    say('RESULT', await (await src('db.ts')).pendingMigrations())
  } else if (action === 'known') {
    const { knownSchema, releaseMigrations, RETIRED_TABLES } = await src('db/restore.ts')
    say('RESULT', { tables: Object.fromEntries(await knownSchema()), migrations: await releaseMigrations(), retired: RETIRED_TABLES })
  } else if (action === 'backup') {
    say('RESULT', await (await src('backup.ts')).createBackup())
  } else if (action === 'restore') {
    const { restoreBackup } = await src('restore.ts')
    const result = await restoreBackup(args.file, {
      deadline: args.deadline,
      onProgress: async (progress) => {
        say('PHASE', progress)
        if (progress.phase === args.stallAt) await new Promise(() => {}) // the test kills this process now
      },
    })
    say('RESULT', result)
  } else if (action === 'load') { // the engine's loader on a table of the test's own, to cover column types the release has no table for
    const { load } = await src('db/restore.ts')
    const live = new Map(Object.entries(args.live))
    await load(live, args.expected, async (insert) => { for (const [table, rows] of args.rows) await insert(table, rows) }, async () => {})
    say('RESULT', null)
  } else throw new Error('unknown action')
} catch (error) {
  say('ERROR', { code: error?.code, detail: error?.detail, message: error?.message })
  process.exitCode = 1
}
process.exit()
