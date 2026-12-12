// Live notices (#190) on a built release and a real database. NOT YET RUN when written. Needs TEST_DATABASES (see tests/database.test.mjs).
// Rules: /api/notices is for a signed-in person only (401), from the same origin only (403), never cached; it returns only that person's own unread notices
// newer than `since`, as kind, words and link (no address, no record content); a bad cursor is ignored; the poll does not move the session's idle time.
// /api/notices/stream (Server-Sent Events) has the same refusals, says `ready` at once, delivers a notice written after the connection within about 3 s, resumes from
// Last-Event-ID, shows only the own notices, answers 503 over 25 open streams, and ends by itself (about 45 s) with a retry hint.
// noticeHolders picks the CURRENT holders of an office, or of the seats that grant a permission, and nobody whose seat has ended.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('live notices tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const emails = { admin: 'live-admin@example.org', sec: 'live-sec@example.org', tre: 'live-tre@example.org' }

for (const server of databases) describe(`live notices on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  let d, app, ids, sec, tre
  const same = { 'sec-fetch-site': 'same-origin' }
  const poll = (b, query = '', extra = same) => app.request('GET', `/api/notices${query}`, b.headers(extra))
  const json = async (b, query) => JSON.parse((await poll(b, query)).text)
  // The test writes created_at with the database's clock and the server compares with its own: wait out a few ms of difference after a cursor is taken.
  const settle = () => new Promise((r) => setTimeout(r, 1200))
  const notice = async (user, kind, minutesAgo = 0, { read = false } = {}) => {
    const id = randomUUID()
    await d.q(`insert into notices (id, user_id, kind, office_id, office_name, record_type, record_id, created_at, read_at) values (?, ?, ?, null, 'Treasurer', 'office_transfer', ?, ${d.ago(minutesAgo * 60)}, ${read ? d.ago(0) : 'null'})`, [id, user, kind, randomUUID()])
    return id
  }
  before(async () => {
    d = await ownDatabase(server, 'livenotices')
    app = await startApp({ database: d.database })
    assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    ids = { admin: await makeAdministrator(d, emails.admin), sec: randomUUID(), tre: randomUUID() }
    for (const key of ['sec', 'tre']) await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [ids[key], emails[key]])
    ;[sec, tre] = [browser(app), browser(app)]
    await recover(app, sec, emails.sec); await recover(app, tre, emails.tre)
  })
  after(async () => { await app?.stop(); await d?.drop() })

  test('a stranger gets 401 and another origin 403, and nothing is cached', async () => {
    assert.equal((await poll(browser(app))).status, 401)
    assert.equal((await poll(sec, '', { 'sec-fetch-site': 'cross-site' })).status, 403)
    assert.equal((await poll(sec, '', {})).status, 403, 'neither a fetch-site header nor an Origin')
    assert.match((await poll(sec)).headers['cache-control'], /no-store/)
  })

  test('without a cursor nothing is announced, and the cursor is the server clock', async () => {
    await notice(ids.sec, 'transfer.completed.self', 5)
    const first = await json(sec)
    assert.deepEqual(first.latest, [])
    assert.equal(first.unread, 1)
    assert.match(first.cursor, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
  })

  test('only the own, unread notices newer than the cursor come back, as words and a link, with no record content', async () => {
    const since = (await json(sec)).cursor
    await settle()
    const mine = await notice(ids.sec, 'transfer.completed.self')
    await notice(ids.sec, 'transfer.accepted', 0, { read: true })
    await notice(ids.sec, 'transfer.cancelled', 60) // older than the cursor
    await notice(ids.tre, 'transfer.cancelled') // somebody else's
    const answer = await json(sec, `?since=${encodeURIComponent(since)}`)
    assert.deepEqual(answer.latest.map((n) => n.id), [mine])
    assert.equal(answer.latest[0].kind, 'transfer.completed.self')
    assert.equal(answer.latest[0].href, `/notices#n-${mine}`)
    assert.match(answer.latest[0].text, /Treasurer/)
    assert.deepEqual(Object.keys(answer.latest[0]).sort(), ['at', 'href', 'id', 'kind', 'text'])
    assert.ok(!JSON.stringify(answer).includes('office_transfer') && !JSON.stringify(answer).includes('@'))
    assert.equal((await json(sec, `?since=${encodeURIComponent(answer.cursor)}`)).latest.length, 0, 'asked again from the new cursor: nothing repeats')
    assert.equal((await json(tre, `?since=${encodeURIComponent(since)}`)).latest.length, 1, 'the other person gets only their own')
  })

  test('a bad cursor is the same as none; no more than five at a time, and none is skipped', async () => {
    for (const bad of ['?since=yesterday', '?since=2026-01-01', `?since=${'9'.repeat(40)}`, "?since=' or 1=1 --"]) assert.deepEqual((await json(sec, `?since=${encodeURIComponent(bad.slice(7))}`)).latest, [], bad)
    const since = (await json(sec)).cursor
    await settle()
    for (let i = 0; i < 7; i++) { await notice(ids.sec, 'handover.started'); await new Promise((r) => setTimeout(r, 5)) }
    const one = await json(sec, `?since=${encodeURIComponent(since)}`)
    assert.equal(one.latest.length, 5)
    const two = await json(sec, `?since=${encodeURIComponent(one.cursor)}`)
    assert.equal(two.latest.length, 2)
    assert.equal(new Set([...one.latest, ...two.latest].map((n) => n.id)).size, 7)
  })

  // A stream held open: what has arrived so far is in text(); close() lets go.
  const stream = (b, { query = '', extra = same } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ agent: false, socketPath: path.join(app.base, 's'), method: 'GET', path: `/api/notices/stream${query}`, headers: { host: 'lodge.test', ...b.headers(extra) } }, (res) => {
      let text = ''; res.setEncoding('utf8').on('data', (c) => (text += c))
      const done = new Promise((r) => res.on('close', r))
      resolve({ status: res.statusCode, headers: res.headers, text: () => text, done, close: () => req.destroy(), has: async (re, ms = 3500) => { for (let t = 0; t < ms; t += 100) { if (re.test(text)) return true; await new Promise((r) => setTimeout(r, 100)) } return re.test(text) } })
    })
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e) }).end()
  })

  test('the stream refuses a stranger (401) and another origin (403), says ready at once with the right headers, and never shows a stranger a notice', async () => {
    assert.equal((await stream(browser(app))).status, 401)
    assert.equal((await stream(sec, { extra: { 'sec-fetch-site': 'cross-site' } })).status, 403)
    assert.equal((await stream(sec, { extra: {} })).status, 403)
    const s = await stream(sec)
    try {
      assert.equal(s.status, 200)
      assert.match(s.headers['content-type'], /text\/event-stream/)
      assert.match(s.headers['cache-control'], /no-store/); assert.match(s.headers['cache-control'], /no-transform/)
      assert.equal(s.headers['x-accel-buffering'], 'no')
      assert.ok(await s.has(/event: ready/, 1500), 'ready comes at once')
    } finally { s.close() }
  })

  test('a notice written after the connection arrives within about 3 s, only the own one, and again never twice', async () => {
    const s = await stream(sec)
    try {
      assert.ok(await s.has(/event: ready/, 1500))
      await settle()
      const mine = await notice(ids.sec, 'transfer.completed.self'); await notice(ids.tre, 'transfer.cancelled')
      assert.ok(await s.has(new RegExp(`event: notice\\ndata: .*${mine}`)), 'delivered')
      assert.equal((s.text().match(/event: notice/g) ?? []).length, 1, 'only the own, and once')
      assert.match(s.text(), new RegExp(`id: \\d{4}-.*\\nevent: notice`), 'the event id is the cursor')
      assert.ok(!s.text().includes('@') && !s.text().includes('office_transfer'))
    } finally { s.close() }
  })

  test('Last-Event-ID resumes: what came after it is sent, what came before is not', async () => {
    const old = await notice(ids.sec, 'handover.started', 5)
    const early = await notice(ids.sec, 'handover.started', 2 / 60) // two seconds before late: made in the same instant their order would be their random ids'
    const late = await notice(ids.sec, 'transfer.accepted')
    const cursor = new Date(Date.now() - 20_000).toISOString()
    const s = await stream(sec, { extra: { ...same, 'last-event-id': cursor } })
    try {
      assert.ok(await s.has(new RegExp(late)))
      assert.ok(await s.has(new RegExp(early)), 'the early one is after the cursor too: both are sent, in order')
      assert.ok(s.text().indexOf(late) > s.text().indexOf(early))
      assert.ok(!s.text().includes(old), 'one from before the cursor is not sent')
    } finally { s.close() }
    const fresh = await stream(sec, { extra: { ...same, 'last-event-id': new Date(Date.now() + 60_000).toISOString() } })
    try { await fresh.has(/event: ready/); await new Promise((r) => setTimeout(r, 1500)); assert.ok(!/event: notice/.test(fresh.text()), 'nothing is older than a cursor in the future') } finally { fresh.close() }
  })

  test('the stream does not move the idle time, and over 25 open streams the answer is 503 with a hint', async () => {
    await d.q(`update sessions set last_seen_at = ${d.ago(600)} where user_id = ?`, [ids.sec])
    const before = String((await d.q('select last_seen_at as t from sessions where user_id = ?', [ids.sec]))[0].t)
    const open = []
    try {
      for (let i = 0; i < 25; i++) { const s = await stream(sec); assert.equal(s.status, 200, `stream ${i + 1}`); open.push(s) }
      const over = await stream(sec)
      assert.equal(over.status, 503); assert.equal(over.headers['x-live'], 'busy'); assert.ok(over.headers['retry-after'])
      assert.equal(String((await d.q('select last_seen_at as t from sessions where user_id = ?', [ids.sec]))[0].t), before)
    } finally { open.forEach((s) => s.close()) }
    await new Promise((r) => setTimeout(r, 500))
    const again = await stream(sec); assert.equal(again.status, 200, 'a closed stream frees its place'); again.close()
  })

  test('a stream ends by itself after about 45 s, with a retry hint', { timeout: 70_000 }, async () => {
    const s = await stream(sec)
    const started = Date.now()
    await s.done
    const seconds = (Date.now() - started) / 1000
    assert.ok(seconds > 40 && seconds < 55, `ended after ${seconds} s`)
    assert.match(s.text(), /retry: \d+\n\n$/)
  })

  test('the poll does not move the idle time of the session', async () => {
    await d.q(`update sessions set last_seen_at = ${d.ago(600)} where user_id = ?`, [ids.sec])
    const before = (await d.q('select last_seen_at as t from sessions where user_id = ?', [ids.sec]))[0].t
    assert.equal((await poll(sec)).status, 200)
    assert.equal(String((await d.q('select last_seen_at as t from sessions where user_id = ?', [ids.sec]))[0].t), String(before))
    await d.q(`update sessions set last_seen_at = ${d.ago(61 * 60)} where user_id = ?`, [ids.sec])
    assert.equal((await poll(sec)).status, 401, 'an idle session is not revived by the poll')
  })

  test('signing out ends an open stream within about 3 s, and nothing is delivered after', async () => {
    const s = await stream(tre)
    assert.equal(s.status, 200); assert.ok(await s.has(/event: ready/, 1500))
    await tre.submit('/home', 'Sign out', {}) // the menu's own button: the normal end of the person's own session
    const closed = await Promise.race([s.done.then(() => true), new Promise((r) => setTimeout(() => r(false), 3500))])
    assert.ok(closed, 'the stream is closed by the server')
    await notice(ids.tre, 'transfer.cancelled')
    await new Promise((r) => setTimeout(r, 1500))
    assert.ok(!/event: notice/.test(s.text()), 'nothing arrives after the end')
  })
})

for (const server of databases) describe(`who a notice goes to on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  let w
  before(async () => { w = await world(server, { mail: false }) })
  after(async () => { await w?.close() })
  const holders = async (by) => { const a = await w.call(0, null, 'holders', by); assert.ok(a.ok, JSON.stringify(a)); return a.result.sort() }
  const end = (assignment) => w.d.q(`update office_assignments set ended_at = ${w.d.ago(1)}, active_marker = null where id = ?`, [assignment])

  test('by office: the present holder, not one whose seat has ended; by permission: the seats that grant it and the Administrator, never other offices', async () => {
    const treasurer = await w.office('Treasurer', { permissions: ['transfers.manage'] }), other = await w.office('Almoner')
    const A = await w.administrator(), T = await w.holder(treasurer), O = await w.holder(other)
    assert.deepEqual(await holders({ officeId: other }), [O.userId])
    assert.deepEqual(await holders({ permission: 'transfers.manage' }), [A.userId, T.userId].sort())
    await end(T.assignment)
    assert.deepEqual(await holders({ officeId: treasurer }), [], 'an ended assignment is nobody')
    assert.deepEqual(await holders({ permission: 'transfers.manage' }), [A.userId], 'and it grants nothing')
    const next = await w.holder(treasurer)
    assert.deepEqual(await holders({ officeId: treasurer }), [next.userId], 'the new holder is told, the former one is not')
  })
})
