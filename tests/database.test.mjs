// Needs EMPTY throwaway databases: TEST_DATABASES='[{"server":"mariadb","url":"mysql://..."}]'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import mysql from 'mysql2/promise'
import pg from 'pg'
import { startApp, tickSecret } from './support/app.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('database tests', { skip: 'TEST_DATABASES is not set' }, () => {})

// Holds the migration lock the way a second running update would.
async function holdLock({ server, url }) {
  if (server === 'postgres') {
    const client = new pg.Client(url); await client.connect()
    await client.query('select pg_advisory_lock(4711001)')
    return () => client.end()
  }
  const client = await mysql.createConnection(url)
  const [[row]] = await client.query("select get_lock(left(concat('akrogon:', database()), 64), 0) as ok")
  assert.equal(Number(row.ok), 1)
  return () => client.end()
}

for (const database of databases) {
  test(`migrations, writes and tick on ${database.server}`, async () => {
    const apps = [await startApp({ database }), await startApp({ database })]
    try {
      const release = await holdLock(database)
      assert.ok((await apps[0].act(1)).status >= 500, 'refused while another update holds the lock')
      assert.equal((await apps[0].report()).database.pendingMigrations.length, 1, 'nothing was applied')
      await release()

      await Promise.all(apps.map((app) => app.act(1)))
      let report = await apps[0].report()
      assert.deepEqual(report.database.pendingMigrations, [])
      const applied = report.events.filter((e) => e.kind === 'migrate').flatMap((e) => e.detail.applied)
      assert.equal(applied.length, 1, 'two updates at once apply the migration once')

      assert.equal((await apps[1].act(2)).status, 200)
      assert.equal((await apps[1].request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })).status, 200)
      report = await apps[0].report()
      assert.equal(report.events.find((e) => e.kind === 'write').detail.text, 'Ακρογωνιαίος λίθος')
      assert.ok(report.events.some((e) => e.kind === 'tick'))
    } finally { await Promise.all(apps.map((app) => app.stop())) }
  })
}
