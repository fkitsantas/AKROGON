// The jobs table and the tick, with real processes: needs a built release and TEST_DATABASES (see tests/database.test.mjs).
// Each server gets a database of its own here, so this file can run beside the others.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp, tickSecret } from './support/app.mjs'
import { auth, connect, sleep } from './support/backups.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('jobs tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  describe(`jobs on ${server.server}`, () => {
    let admin, db, apps, name
    // Times are written as SQL, because the test must not depend on the time zone of this computer or of the driver.
    const ago = (seconds) => (db.postgres ? `(now() - interval '${seconds} seconds')` : `(utc_timestamp(3) - interval ${seconds} second)`)
    const sql = (text) => (db.postgres ? text.replace(/\?/g, () => `$${++sql.n}`) : text)
    const query = (text, values = []) => { sql.n = 0; return db.query(sql(text), values) }
    const row = async (key) => (await query('select * from jobs where idempotency_key = ?', [key]))[0]
    const expire = (key) => query(`update jobs set lease_until = ${ago(5)} where idempotency_key = ?`, [key])
    const events = async (kind, id) => (await query('select detail from pilot_events where kind = ?', [kind])).map((e) => (typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail)).filter((d) => d.id === id)
    const tick = async (app) => { const r = await app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret }); assert.equal(r.status, 200, r.text); return JSON.parse(r.text) }
    const post = (app, body) => app.request('POST', '/api/pilot/jobs', { ...auth, 'content-type': 'application/json' }, body)
    const enqueue = (app, jobs, rollback = false, pause) => post(app, JSON.stringify({ jobs, rollback, pause }))
    const add = async (app, kind, payload = {}) => { const key = randomUUID(); await enqueue(app, [{ kind, key, payload }]); return { key, id: (await row(key)).id } }
    const waitFor = async (key, status) => { for (let i = 0; i < 300; i++) { if ((await row(key))?.status === status) return; await sleep(20) } throw new Error(`${key} never became ${status}`) }
    // The job is marked running just before its handler starts, so a kill must wait for the handler's first event.
    const started = async (id) => { for (let i = 0; i < 300; i++) { if ((await events('job-start', id)).length) return; await sleep(20) } throw new Error('the handler never started') }
    const start = () => startApp({ database: { server: server.server, url: new URL(`/${name}`, server.url).href }, settings: { updates: { channel: 'off' } }, env: { TZ: 'Asia/Kolkata' } }) // not UTC, so a time zone fault shows

    before(async () => {
      admin = await connect(server)
      name = `jobs_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      await admin.query(server.server === 'postgres' ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
      db = await connect({ server: server.server, url: new URL(`/${name}`, server.url).href })
      apps = [await start(), await start()]
      assert.equal((await apps[0].act(1)).status, 200) // applies the migrations
    })
    after(async () => {
      await Promise.all((apps ?? []).map((app) => app.stop()))
      await db?.end()
      if (admin) { await admin.query(`drop database if exists ${name}`); await admin.end() }
    })

    test('the same key twice is one job, and a rolled-back transaction leaves none', async () => {
      const key = randomUUID()
      const first = JSON.parse((await enqueue(apps[0], [{ kind: 'pilot.note', key }])).text).added[0]
      const second = JSON.parse((await enqueue(apps[1], [{ kind: 'pilot.note', key }, { kind: 'pilot.note', key }])).text).added
      assert.equal(first.created, true)
      assert.deepEqual(second.map((j) => [j.id, j.created]), [[first.id, false], [first.id, false]])
      const racing = randomUUID()
      const both = await Promise.all(apps.map((app) => enqueue(app, [{ kind: 'pilot.note', key: racing }])))
      assert.deepEqual(both.map((r) => r.status), [200, 200], 'a lost race is not an error')
      assert.equal((await query('select count(*) as n from jobs where idempotency_key in (?, ?)', [key, racing]))[0].n.toString(), '2')

      const rolled = randomUUID()
      const r = await enqueue(apps[0], [{ kind: 'pilot.note', key: rolled }], true)
      assert.equal(r.status, 409)
      assert.equal(await row(rolled), undefined, 'the job went with the transaction')
    })

    test('two overlapping ticks run each job once', async () => {
      const jobs = await Promise.all(Array.from({ length: 10 }, () => add(apps[0], 'pilot.hold', { ms: 100 })))
      const [a, b] = await Promise.all(apps.map(tick))
      assert.ok(a.jobs.ran > 0 && b.jobs.ran > 0, `both ticks worked: ${JSON.stringify(a.jobs)} and ${JSON.stringify(b.jobs)}`)
      for (const { key, id } of jobs) {
        assert.equal((await row(key)).status, 'done')
        assert.equal(Number((await row(key)).attempts), 1)
        assert.equal((await events('job-start', id)).length, 1, 'ran once')
      }
    })

    test('a runner killed with SIGKILL leaves a job that is picked up after its lease ends', async () => {
      const [killed, survivor] = [await start(), apps[1]]
      const { key, id } = await add(survivor, 'pilot.hold', { ms: 5000 })
      killed.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret }).catch(() => {})
      await started(id)
      await killed.stop()
      assert.equal((await row(key)).status, 'running', 'the dead runner leaves the lease behind')
      await tick(survivor)
      assert.equal((await row(key)).status, 'running', 'while the lease lasts nobody takes it')
      assert.equal((await events('job-start', id)).length, 1)

      await expire(key)
      await tick(survivor)
      const done = await row(key)
      assert.equal(done.status, 'done')
      assert.equal(Number(done.attempts), 2)
      assert.equal(done.lease_token, null)
      assert.deepEqual((await events('job-end', id)).map((e) => e.attempt), [2])
    })

    test('a job that may have had an outside effect becomes uncertain and is not run again', async () => {
      const killed = await start()
      const { key, id } = await add(apps[1], 'pilot.once', { ms: 5000 })
      killed.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret }).catch(() => {})
      await started(id)
      await killed.stop()
      await expire(key)
      const summary = (await tick(apps[1])).jobs
      assert.equal(summary.uncertain, 1)
      const stuck = await row(key)
      assert.deepEqual([stuck.status, stuck.error], ['uncertain', 'RUNNER_LOST'])
      await tick(apps[0])
      assert.equal((await events('job-start', id)).length, 1, 'never run a second time')
    })

    test('a runner that finishes after its lease was taken over is refused', async () => {
      const { key, id } = await add(apps[0], 'pilot.hold', { ms: 2500 })
      const slow = tick(apps[0])
      await waitFor(key, 'running')
      await expire(key)
      const takeover = await tick(apps[1])
      assert.ok(takeover.jobs.ran >= 1)
      assert.equal((await row(key)).status, 'done')
      const late = await slow
      assert.equal(late.jobs.lost, 1, 'the late finisher was told it lost')
      const final = await row(key)
      assert.deepEqual([final.status, Number(final.attempts)], ['done', 2])
      assert.deepEqual((await events('job-end', id)).map((e) => e.attempt).sort(), [1, 2], 'its work was done, but its result was not accepted')
    })

    test('a kind that must not repeat becomes uncertain when it throws, with a code and no message', async () => {
      const { key, id } = await add(apps[0], 'pilot.once', { ms: 0, fail: true })
      assert.equal((await tick(apps[0])).jobs.uncertain, 1)
      const stuck = await row(key)
      assert.deepEqual([stuck.status, stuck.error, Number(stuck.attempts)], ['uncertain', 'PILOT_ONCE', 1])
      await tick(apps[1])
      assert.equal((await events('job-start', id)).length, 1, 'never run a second time')
    })

    test('an enqueue that meets a key committed meanwhile returns that job or fails whole, and one job exists', async (t) => {
      const key = randomUUID()
      const slow = enqueue(apps[0], [{ kind: 'pilot.note', key }], false, 600) // reads first, then waits
      await sleep(250) // the slow call has read by now and is waiting; the fast one then commits the same key
      const fast = JSON.parse((await enqueue(apps[1], [{ kind: 'pilot.note', key }])).text).added[0]
      const r = await slow
      t.diagnostic(`the slow enqueue gave ${r.status}`)
      if (r.status === 200) assert.deepEqual(JSON.parse(r.text).added.map((j) => [j.id, j.created]), [[fast.id, false]])
      else assert.equal(r.status, 409, 'the whole transaction failed, as a stale snapshot requires')
      assert.equal((await query('select count(*) as n from jobs where idempotency_key = ?', [key]))[0].n.toString(), '1')
      const again = JSON.parse((await enqueue(apps[0], [{ kind: 'pilot.note', key }])).text).added[0]
      assert.deepEqual([again.id, again.created], [fast.id, false], 'running it again works')
    })

    test('an invalid request body gives 400', async () => {
      const bad = ['not json', '[]', '{}', '{"jobs":"x"}', '{"jobs":[{"kind":"a"}]}', '{"jobs":[{"kind":"a","key":""}]}', '{"jobs":[null]}', '{"jobs":[{"kind":"a","key":"k","payload":[]}]}', '{"jobs":[],"pause":99999}']
      for (const body of bad) assert.equal((await post(apps[0], body)).status, 400, body)
      assert.equal((await query("select count(*) as n from jobs where idempotency_key = 'k'"))[0].n.toString(), '0')
    })

    test('retries back off, stop at the limit, store only a code and never stop other jobs', async () => {
      const bad = await add(apps[0], 'pilot.fail')
      const good = await add(apps[0], 'pilot.note')
      const first = (await tick(apps[0])).jobs
      assert.deepEqual([first.retried, (await row(good.key)).status], [1, 'done'])
      let failing = await row(bad.key)
      assert.deepEqual([failing.status, Number(failing.attempts), failing.error], ['queued', 1, 'PILOT_FAIL'])
      await tick(apps[1])
      assert.equal(Number((await row(bad.key)).attempts), 1, 'not again before the back-off has passed')
      for (let attempt = 2; attempt <= 5; attempt++) {
        await query('update jobs set run_at = ? where idempotency_key = ?', [new Date(0), bad.key])
        await tick(apps[attempt % 2])
        failing = await row(bad.key)
        assert.equal(Number(failing.attempts), attempt)
      }
      assert.deepEqual([failing.status, failing.error], ['failed', 'PILOT_FAIL'])
      await query('update jobs set run_at = ? where idempotency_key = ?', [new Date(0), bad.key])
      await tick(apps[0])
      assert.equal(Number((await row(bad.key)).attempts), 5, 'stopped at the limit')
      assert.equal((await events('job-fail', bad.id)).length, 5)
      assert.doesNotMatch(JSON.stringify(await query('select * from jobs where id = ?', [bad.id])), /secret detail/)
    })

    test('finished jobs are deleted after the retention period, others are kept', async () => {
      const put = (key, status, finished) => query(`insert into jobs (id, kind, payload, idempotency_key, status, run_at, attempts, created_at, finished_at) values (?, 'pilot.note', '{}', ?, ?, ${ago(99999999)}, 1, ${ago(99999999)}, ${finished ? ago(finished) : 'null'})`, [randomUUID(), key, status])
      const day = 86400
      await put('old-done', 'done', 31 * day)
      await put('new-done', 'done', day)
      await put('old-failed', 'failed', 31 * day)
      await put('old-uncertain', 'uncertain', 31 * day)
      await query("delete from jobs where idempotency_key like 'jobs.cleanup:%'") // the daily cleanup job already ran today
      await tick(apps[0])
      assert.equal(await row('old-done'), undefined)
      for (const key of ['new-done', 'old-failed', 'old-uncertain']) assert.ok(await row(key), key)
    })

    test('the tick still refuses a wrong secret', async () => {
      assert.equal((await apps[0].request('POST', '/api/internal/tick', { 'x-akrogon-tick': 'wrong' })).status, 403)
    })
  })
}
