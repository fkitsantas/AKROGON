// Values stay values on a server whose SQL mode has NO_BACKSLASH_ESCAPES. It changes that setting for the whole server, so it runs alone:
// TEST_DATABASES=... node --test tests/quoting.mjs   (needs a built release; see tests/database.test.mjs)
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { startApp } from './support/app.mjs'
import { auth, connect } from './support/backups.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]').filter((d) => d.server !== 'postgres')
if (!databases.length) test('quoting', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const { server, url } of databases) test(`quotes and backslashes are safe in every SQL mode on ${server}`, async () => {
  const admin = await connect({ server, url })
  const name = `quoting_${randomUUID().slice(0, 8)}`
  const [{ mode }] = await admin.query('select @@global.sql_mode as mode')
  let app
  try {
    await admin.query(`create database ${name} character set utf8mb4 collate utf8mb4_bin`)
    await admin.query("set global sql_mode = concat(@@global.sql_mode, ',NO_BACKSLASH_ESCAPES')")
    app = await startApp({ database: { server, url: new URL(`/${name}`, url).href } })
    assert.equal((await app.act(1)).status, 200)
    const keys = ["nobody' or 1=1 -- ", "a\\' or 1=1 -- ", 'back\\slash']
    for (const key of keys) {
      const answer = await app.request('POST', '/api/pilot/jobs', { ...auth, 'content-type': 'application/json' }, JSON.stringify({ jobs: [{ kind: 'pilot.note', key }] }))
      assert.equal(answer.status, 200, `${key}: ${answer.text}`)
    }
    assert.deepEqual((await admin.query(`select idempotency_key as k from ${name}.jobs`)).map((r) => r.k).sort(), [...keys].sort())
  } finally {
    await app?.stop()
    await admin.query('set global sql_mode = ?', [mode])
    await admin.query(`drop database if exists ${name}`)
    await admin.end()
  }
})
