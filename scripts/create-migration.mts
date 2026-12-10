// npm run migration:create -- <name>
// Writes one migration per database family from the entities. Needs no database once a snapshot exists.
// The first ever run needs MIGRATION_MYSQL_URL and MIGRATION_POSTGRES_URL pointing at empty databases.
// Run it after changing an entity, then read the SQL of both families and add the new files to src/migrations/index.ts (see docs/database-strategy.md).
// It writes only under src/migrations. The two databases of the first ever run must be empty throwaway ones, never a lodge's.
import { existsSync } from 'node:fs'
import { ormOptions } from '../src/platform/orm-options.ts'

const name = process.argv[2]
if (!name || !/^[a-z0-9_]+$/.test(name)) throw new Error('Give the migration a name using a-z, 0-9 and _')

for (const family of ['mysql', 'postgres'] as const) {
  const path = `src/migrations/${family}`
  const initial = !existsSync(`${path}/.snapshot.json`)
  const env = `MIGRATION_${family.toUpperCase()}_URL`
  const clientUrl = process.env[env] ?? `${family}://none:none@127.0.0.1:1/none`
  if (initial && !process.env[env]) throw new Error(`First migration: set ${env}`)
  const { MikroORM } = family === 'mysql' ? await import('@mikro-orm/mysql') : await import('@mikro-orm/postgresql')
  const orm = await MikroORM.init({
    ...ormOptions(family === 'postgres'), clientUrl,
    migrations: { path, snapshotName: '.snapshot', snapshotOnMigrate: false },
  } as never)
  const result = await (orm as any).migrator.create(undefined, false, initial, name)
  console.log(`${family}: ${result.fileName || 'no changes'}\n${result.diff.up.join('\n')}`)
  await orm.close(true)
}
