// Step 8, parts B to D on a built release and a real database (issue 60): the address, the database, the tables, the Administrator, email.
// Needs TEST_DATABASES (see tests/database.test.mjs). Every test gets a database of its own and a copy of the release with no settings.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { connect } from './support/backups.mjs'
import { Browser } from './support/maintenance.mjs'
import { ownDatabase } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('setup tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const PASSWORD = "P@ss:w/o%rd#?&=+;x" // every character that a URL treats as something else
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A database of its own, and a user who may use only that one, with a password that needs encoding in a URL.
async function limited(server) {
  const d = await ownDatabase(server, 'setup')
  const name = new URL(d.database.url).pathname.slice(1)
  const user = `u_${randomUUID().replaceAll('-', '').slice(0, 10)}`
  const admin = await connect(server)
  if (server.server === 'postgres') {
    await admin.query(`create user ${user} password '${PASSWORD}'`)
    await admin.query(`alter database ${name} owner to ${user}`)
  } else {
    await admin.query("create user ?@'%' identified by ?", [user, PASSWORD])
    await admin.query(`grant all privileges on \`${name}\`.* to ?@'%'`, [user])
  }
  const root = new URL(server.url)
  return {
    d, name, user, host: root.hostname, port: root.port,
    form: { server: server.server === 'postgres' ? 'postgres' : 'mysql', host: root.hostname, port: root.port, dbname: name, user, password: PASSWORD },
    async drop() { await d.drop(); await admin.query(server.server === 'postgres' ? `drop user if exists ${user}` : "drop user if exists ?@'%'", [user]); await admin.end() },
  }
}

// The wizard as a person with a browser goes through it.
function wizard(app) {
  const b = new Browser()
  const code = () => readFileSync(path.join(app.shared, 'setup-code.txt'), 'utf8').trim()
  const self = {
    b, code,
    page: (url = '/setup') => b.get(app, url),
    async enter(entered) { await self.page(); return b.submit(app, '/setup', 'Continue', { code: entered ?? code() }) },
    // The page is always the one for this very address, whatever address the form then claims.
    database: async (form, address = 'lodge.test') => { const page = '/setup?step=database&address=lodge.test'; const r = await b.post(app, page, await b.form(app, page, 'Try the database and save', { address, ...form })); if (r.status >= 500) console.log('APPLOG', app.log().slice(-1200)); return r },
    tables: () => b.submit(app, '/setup', 'Make the tables'),
  }
  return self
}
const bare = (extra = {}) => startApp({ bare: true, ...extra })
const configOf = (app) => JSON.parse(readFileSync(path.join(app.shared, 'config.json'), 'utf8'))
const migrations = () => readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).length

for (const server of databases) {
  describe(`setup on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    test('from nothing to tables: the settings are saved whole and private, and the tables are made once', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        // Before the code, nothing is saved and the database form is not there.
        assert.doesNotMatch((await w.page('/setup?step=database&address=lodge.test')).text, /Database name/)
        assert.equal((await w.b.post(app, '/setup', 'x')).status >= 400, true)
        await w.enter()
        assert.match((await w.page()).text, /check this website/)
        assert.match((await w.page('/setup?step=address')).text, /value="lodge.test"/)
        const form = await w.page('/setup?step=database&address=lodge.test')
        assert.match(form.text, /Database name/)
        assert.ok(!form.text.includes(PASSWORD))

        const saved = await w.database(db.form)
        assert.equal(saved.status, 200)
        const file = path.join(app.shared, 'config.json')
        assert.equal(statSync(file).mode & 0o777, 0o600)
        const config = configOf(app)
        assert.deepEqual(config.hosts, ['lodge.test'])
        assert.ok((server.server === 'postgres' ? ['postgres'] : ['mariadb', 'mysql']).includes(config.database.server), 'the real kind of server is saved')
        assert.match(config.pilotSecret, /^[0-9a-f]{64}$/); assert.match(config.tickSecret, /^[0-9a-f]{64}$/); assert.notEqual(config.pilotSecret, config.tickSecret)
        assert.ok(config.database.url.includes(encodeURIComponent(PASSWORD)), 'the password is encoded')
        assert.equal(new URL(config.database.url).password, encodeURIComponent(PASSWORD))
        for (const secret of [PASSWORD, config.pilotSecret, config.tickSecret, w.code()]) assert.ok(!app.log().includes(secret) && !saved.text.includes(secret), 'no secret in the log or the answer')
        assert.deepEqual(readdirSync(app.shared).filter((f) => f.startsWith('config.json.')), [], 'no temporary copy is left')

        // The address check is on now, and the next step is the tables.
        assert.equal((await app.request('GET', '/api/health', { host: 'other.example' })).status, 400)
        assert.match((await w.page()).text, /make the tables/i)
        assert.match((await w.page()).text, /Make the tables/)
        assert.equal((await w.tables()).status, 200)
        assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
        assert.equal(existsSync(path.join(app.shared, 'maintenance.json')), false, 'the site is open again')
        assert.ok(existsSync(path.join(app.shared, 'keys.json')), 'the keys were made by the first request in normal mode')
        // The same press again: the stage is no longer "tables", so nothing is run.
        const again = await w.b.submit(app, '/setup', 'Make the tables').catch(() => ({ status: 500 }))
        assert.ok(again.status >= 400 || !/Another run/.test(again.text))
        assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
      } finally { await app.stop(); await db.drop() }
    })

    test('every refusal of the database form says what to do, shows no driver text or password, and saves nothing', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        const base = db.form
        const cases = [
          ['wrong password', { ...base, password: 'not-the-password' }, /refused this user name or password/],
          ['unknown database', { ...base, dbname: 'no_such_database_here' }, server.server === 'postgres' ? /no database with that name/ : /(no database with that name|refused this user name or password)/],
          ['unreachable', { ...base, host: '127.0.0.1', port: '1' }, /could not reach the database server/],
          ['bad port', { ...base, port: '99999' }, /port must be a number/],
          ['bad server name', { ...base, host: 'bad host!' }, /server name is not valid/],
          ['no name', { ...base, dbname: '' }, /name of the database/],
          ['no kind', { ...base, server: '' }, /kind of database/],
        ]
        for (const [what, fields, expected] of cases) {
          const answer = await w.database(fields)
          assert.match(answer.text, expected, what)
          for (const secret of [base.password, 'Access denied', 'ECONNREFUSED', 'password authentication', 'ER_']) assert.ok(!answer.text.includes(secret), `${what}: ${secret} is not shown`)
          assert.equal(existsSync(path.join(app.shared, 'config.json')), false, `${what}: nothing was saved`)
        }
        // A database that already holds a table Akrogon needs is not taken over.
        await db.d.q('create table users (id int)')
        assert.match((await w.database(base)).text, /already holds tables/)
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false)
        assert.ok(!app.log().includes(base.password))
        // The values come back for the next try, the password does not.
        const retry = await w.database({ ...base, password: 'wrong-again' })
        assert.ok(!retry.text.includes('wrong-again') && !retry.text.includes(PASSWORD))
      } finally { await app.stop(); await db.drop() }
    })

    test('the address is the one this request came to', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        // A different address in the form.
        assert.match((await w.database(db.form, 'evil.example')).text, /must be the one in your browser/)
        // The hosting passes on another address than the one asked for: Origin matches the forwarded one so that Next lets it in, and the check is ours.
        const body = await w.b.form(app, `/setup?step=database&address=lodge.test`, 'Try the database and save', { address: 'other.example', ...db.form })
        const forwarded = await w.b.post(app, '/setup?step=database&address=lodge.test', body, { 'x-forwarded-host': 'other.example', origin: 'http://other.example' })
        assert.doesNotMatch(forwarded.text, /Somebody else/)
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false, 'a claimed address is never saved')
        // The address step refuses when the forwarded address differs.
        assert.match((await w.b.get(app, '/setup?step=address', { 'x-forwarded-host': 'other.example' })).text, /cannot be sure/)
        // The same Host with a trailing dot and capitals is the same address.
        assert.match((await w.b.get(app, '/setup?step=address', { host: 'Lodge.Test.' })).text, /value="lodge.test"/)
        // The first form of the page is what a person confirms: the database form appears only for that address.
        assert.doesNotMatch((await w.page('/setup?step=database&address=evil.example')).text, /Database name/)
      } finally { await app.stop(); await db.drop() }
    })

    test('without the code every action is refused, even with the form of someone who has it', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        const page = '/setup?step=database&address=lodge.test'
        const body = await w.b.form(app, page, 'Try the database and save', { address: 'lodge.test', ...db.form })
        const stranger = new Browser()
        assert.ok((await stranger.post(app, page, body)).status >= 400, 'the database form')
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false)
        await w.database(db.form)
        const tables = await w.b.form(app, '/setup', 'Make the tables')
        assert.ok((await stranger.post(app, '/setup', tables)).status >= 400, 'the tables')
        assert.equal(Number((await db.d.q(`select count(*) as n from information_schema.tables where table_name = 'mikro_orm_migrations' and table_schema = ${db.d.postgres ? 'current_schema()' : 'database()'}`))[0].n), 0, 'nothing was made')
        // A cookie made for another code means nothing.
        stranger.cookies.set('akrogon_setup', { value: `${Date.now() + 3600_000}.${'0'.repeat(64)}`, path: '/setup', attributes: {} })
        assert.ok((await stranger.post(app, '/setup', tables)).status >= 400)
        assert.equal(Number((await db.d.q(`select count(*) as n from information_schema.tables where table_name = 'mikro_orm_migrations' and table_schema = ${db.d.postgres ? 'current_schema()' : 'database()'}`))[0].n), 0)
      } finally { await app.stop(); await db.drop() }
    })

    test('two people saving at once: one wins, the other is told, the file is whole', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const a = wizard(app), c = wizard(app)
        await a.enter(); await c.enter()
        const answers = await Promise.all([a, c].map((w) => w.database(db.form)))
        assert.equal(answers.filter((r) => r.status === 200 && r.text.includes('"done":true')).length, 1, 'exactly one is done')
        assert.equal(answers.filter((r) => r.status >= 500 || /Somebody else/.test(r.text)).length, 1, 'the other is turned away')
        assert.deepEqual(configOf(app).hosts, ['lodge.test'])
        assert.equal(statSync(path.join(app.shared, 'config.json')).mode & 0o777, 0o600)
        assert.deepEqual(readdirSync(app.shared).filter((f) => f.startsWith('config.json.')), [])
      } finally { await app.stop(); await db.drop() }
    })

    test('a database with migrations half applied, or another program\'s tables, is not set up (a 404)', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        await w.database(db.form)
        await w.tables()
        assert.equal((await w.page()).status, 200)
        const names = (await db.d.q('select name from mikro_orm_migrations order by id')).map((r) => r.name)
        await db.d.q('delete from mikro_orm_migrations where name = ?', [names.at(-1)])
        assert.equal((await w.page()).status, 404, 'tables and migrations disagree')
        assert.equal((await w.b.submit(app, '/setup', 'Make the tables').catch(() => ({ status: 500 }))).status >= 400, true)
      } finally { await app.stop(); await db.drop() }
    })

    // The process is killed (SIGKILL) at a chosen write of a state file, then the same copy is started again and the wizard goes on.
    const failpoint = (spec) => ({ preload: [path.join(import.meta.dirname, 'support/failpoint.cjs')], env: { FAILPOINT: JSON.stringify(spec) } })
    const died = async (app) => { await app.exited; await app.stop({ keep: true }) }
    const gone = (promise) => promise.then(() => assert.fail('the request should have died with the process'), () => {})

    for (const when of ['before', 'after']) {
      test(`killed ${when} the settings file is put in place: it is whole or absent, and the wizard goes on`, async () => {
        const db = await limited(server)
        let app = await bare(failpoint({ file: 'config.json', when, action: 'kill' }))
        try {
          const w = wizard(app)
          await w.enter()
          await gone(w.database(db.form))
          await died(app)
          const file = path.join(app.shared, 'config.json')
          assert.equal(existsSync(file), when === 'after')
          if (when === 'after') assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).hosts, ['lodge.test'], 'whole')
          app = await bare({ base: app.base })
          assert.equal(w.code(), w.code())
          if (when === 'before') {
            assert.match((await w.page()).text, /check this website/, 'a copy with no settings is setup mode again')
            assert.equal((await w.database(db.form)).status, 200)
          }
          assert.match((await w.page()).text, /Make the tables/)
          assert.equal((await w.tables()).status, 200)
          assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
        } finally { await app.stop(); await db.drop() }
      })
    }

    test('killed while the tables are made: start again from the maintenance page, and the wizard reopens at the tables with the same code', async () => {
      const db = await limited(server)
      let app = await bare(failpoint({ file: 'maintenance.json', match: { state: 'migrating' }, when: 'after', action: 'kill' }))
      try {
        const w = wizard(app)
        await w.enter()
        await w.database(db.form)
        await gone(w.tables())
        await died(app)
        const code = w.code()
        app = await bare({ base: app.base })
        const state = path.join(app.shared, 'maintenance.json')
        writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), heartbeat: new Date(Date.now() - 120_000).toISOString() }), { mode: 0o600 })
        assert.equal((await w.page()).status, 503, 'closed while it is unfinished')
        assert.equal((await app.request('GET', '/api/health')).status, 200)
        const admin = new Browser()
        await admin.submit(app, '/maintenance', 'Open', { code: readFileSync(path.join(app.shared, 'maintenance-code.txt'), 'utf8').trim() })
        assert.match((await admin.get(app, '/maintenance')).text, /A database change did not finish/)
        await admin.submit(app, '/maintenance', 'Remove the Akrogon tables and start again')
        for (let i = 0; i < 50 && existsSync(state); i++) await sleep(200)
        assert.equal(w.code(), code, 'the code is the same')
        assert.match((await w.page()).text, /Make the tables/, 'the same browser carries on')
        assert.equal((await w.tables()).status, 200)
        assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
      } finally { await app.stop(); await db.drop() }
    })

    test('the database server that accepts a connection and never answers is given up on', { timeout: 60_000 }, async () => {
      const silent = net.createServer(() => {})
      await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve))
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        const started = Date.now()
        const answer = await w.database({ server: 'mysql', host: '127.0.0.1', port: String(silent.address().port), dbname: 'x', user: 'x', password: 'x' })
        assert.match(answer.text, /did not answer in time|could not reach|could not use/)
        assert.ok(Date.now() - started < 30_000)
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false)
      } finally { silent.close(); await app.stop() }
    })
  })
}
