// Step 8, parts B to D on a built release and a real database (issue 60): the address, the database, the tables, the Administrator, email.
// Needs TEST_DATABASES (see tests/database.test.mjs). Every test gets a database of its own and a copy of the release with no settings.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createHmac } from 'node:crypto'
import { actionId, startApp } from './support/app.mjs'
import { connect } from './support/backups.mjs'
import { Browser } from './support/maintenance.mjs'
import { downgradeMeetings } from './support/offices-down.mjs'
import { ADMIN_OFFICE, browser, makeAdministrator, ownDatabase, recover, smtpServer } from './support/sign-in.mjs'
import { assertStartingPermissions } from './support/starting-set.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('setup tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const PASSWORD = "P@ss:w/o%rd#?&=+;x" // every character that a URL treats as something else
const plain = (html) => html.replaceAll('<!-- -->', '')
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
    async drop() { await d.drop(); await (server.server === 'postgres' ? admin.query(`drop user if exists ${user}`) : admin.query("drop user if exists ?@'%'", [user])); await admin.end() },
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
    database: async (form, address = 'lodge.test') => { const page = '/setup?step=database&address=lodge.test'; const r = await b.post(app, page, await b.form(app, page, 'Check the database and save', { address, ...form })); return r },
    tables: () => b.submit(app, '/setup', 'Prepare the database'),
    // The question of what the installation runs (the answer of a lodge by default).
    bodies: (answer = ANSWER.lodge) => b.submit(app, '/setup', 'Save and continue', answer),
  }
  return self
}
const ANSWER = {
  lodge: { run: 'lodge', lodgeName: 'Lodge of Fidelity', lodgeNumber: 'No. 3' },
  chapter: { run: 'chapter', chapterName: 'Chapter of Fidelity', chapterNumber: 'No. 3' },
  both: { run: 'both', lodgeName: 'Lodge of Fidelity', lodgeNumber: 'No. 3', chapterName: 'Chapter of Fidelity', chapterNumber: 'No. 3', sharedName: 'Fidelity', joinStyle: 'line' },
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
        assert.match((await w.page()).text, /Check this website/)
        assert.match((await w.page('/setup?step=address')).text, /value="lodge.test"/)
        const form = await w.page('/setup?step=database&address=lodge.test')
        assert.match(form.text, /Database name/)
        assert.ok(!form.text.includes(PASSWORD))

        const saved = await w.database(db.form)
        assert.equal(saved.status, 200)
        const file = path.join(app.shared, 'config.json')
        assert.equal(statSync(file).mode & 0o777, 0o600)
        const config = configOf(app)
        assert.deepEqual(config.hosts, ['lodge.test', 'www.lodge.test'])
        assert.ok((server.server === 'postgres' ? ['postgres'] : ['mariadb', 'mysql']).includes(config.database.server), 'the real kind of server is saved')
        assert.match(config.pilotSecret, /^[0-9a-f]{64}$/); assert.match(config.tickSecret, /^[0-9a-f]{64}$/); assert.notEqual(config.pilotSecret, config.tickSecret)
        assert.ok(config.database.url.includes(encodeURIComponent(PASSWORD)), 'the password is encoded')
        assert.equal(new URL(config.database.url).password, encodeURIComponent(PASSWORD))
        for (const secret of [PASSWORD, config.pilotSecret, config.tickSecret, w.code()]) assert.ok(!app.log().includes(secret) && !saved.text.includes(secret), 'no secret in the log or the answer')
        assert.deepEqual(readdirSync(app.shared).filter((f) => f.startsWith('config.json.')), [], 'no temporary copy is left')

        // The address check is on now, and the next step is the tables.
        assert.equal((await app.request('GET', '/api/health', { host: 'other.example' })).status, 400)
        assert.match((await w.page()).text, /Prepare the database/)
        assert.match((await w.page()).text, /Prepare the database/)
        assert.equal((await w.tables()).status, 200)
        assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
        assert.equal(existsSync(path.join(app.shared, 'maintenance.json')), false, 'the site is open again')
        assert.ok(existsSync(path.join(app.shared, 'keys.json')), 'the keys were made by the first request in normal mode')
        // The same press again: the stage is no longer "tables", so nothing is run.
        const again = await w.b.submit(app, '/setup', 'Prepare the database').catch(() => ({ status: 500 }))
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
          ['unreachable by name (two addresses)', { ...base, host: 'localhost', port: '1' }, /could not reach the database server/],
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
        // A failed system check says what to do, and the header the real host sends ("https, https") passes.
        const insecure = plain((await w.b.get(app, '/setup', { host: 'lodge.example.org', 'x-forwarded-proto': 'http' })).text)
        assert.match(insecure, /<li>(?:(?!<\/li>)[^])*Secure connection \(HTTPS\)(?:(?!<\/li>)[^])*Needs attention/)
        assert.match(insecure, /AutoSSL/)
        assert.match(plain((await w.b.get(app, '/setup', { host: 'lodge.example.org', 'x-forwarded-proto': 'https, https' })).text), /<li>(?:(?!<\/li>)[^])*Secure connection \(HTTPS\)(?:(?!<\/li>)[^])*>OK</)
        // A different address in the form.
        assert.match((await w.database(db.form, 'evil.example')).text, /must be the one in your browser/)
        // The hosting passes on another address than the one asked for: Origin matches the forwarded one so that Next lets it in, and the check is ours.
        const body = await w.b.form(app, `/setup?step=database&address=lodge.test`, 'Check the database and save', { address: 'lodge.test', ...db.form })
        const forwarded = await w.b.post(app, '/setup?step=database&address=lodge.test', body, { 'x-forwarded-host': 'other.example', origin: 'http://other.example' })
        assert.match(forwarded.text, /must be the one in your browser/, 'the address in the form is right, the forwarded one is not')
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false, 'a claimed address is never saved')
        // The address step refuses when the forwarded address differs.
        assert.match((await w.b.get(app, '/setup?step=address', { 'x-forwarded-host': 'other.example' })).text, /cannot be sure/)
        // The same Host with a trailing dot and capitals is the same address.
        assert.match((await w.b.get(app, '/setup?step=address', { host: 'Lodge.Test.' })).text, /value="lodge.test"/)
        // The first form of the page is what a person confirms: the database form appears only for that address.
        assert.doesNotMatch((await w.page('/setup?step=database&address=evil.example')).text, /Database name/)
      } finally { await app.stop(); await db.drop() }
    })

    test('the address is saved with and without www, but not for localhost, a number or a port', async () => {
      const db = await limited(server)
      try {
        for (const [host, expected] of [['www.lodge.test', ['www.lodge.test', 'lodge.test']], ['lodge.test', ['lodge.test', 'www.lodge.test']], ['localhost:8080', ['localhost:8080']], ['203.0.113.7', ['203.0.113.7']], ['lodge.test:8443', ['lodge.test:8443']]]) {
          const app = await bare()
          try {
            const w = wizard(app)
            await w.enter()
            const body = await w.b.form(app, '/setup?step=database&address=lodge.test', 'Check the database and save', { address: host, ...db.form })
            const answer = await w.b.post(app, `/setup?step=database&address=${host}`, body, { host, origin: `http://${host}` })
            assert.match(answer.text, /"done":true/, host)
            assert.deepEqual(configOf(app).hosts, expected, host)
          } finally { await app.stop() }
        }
      } finally { await db.drop() }
    })

    test('without the code every action is refused, even with the form of someone who has it', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        const page = '/setup?step=database&address=lodge.test'
        const body = await w.b.form(app, page, 'Check the database and save', { address: 'lodge.test', ...db.form })
        const stranger = new Browser()
        assert.ok((await stranger.post(app, page, body)).status >= 400, 'the database form')
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false)
        await w.database(db.form)
        const tables = await w.b.form(app, '/setup', 'Prepare the database')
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
        const loser = answers.find((r) => !r.text.includes('"done":true'))
        assert.equal(loser.status, 200)
        assert.match(loser.text, /Somebody else saved the settings/, 'the other is told, not given an error')
        assert.deepEqual(configOf(app).hosts, ['lodge.test', 'www.lodge.test'])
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
        assert.equal((await w.b.submit(app, '/setup', 'Prepare the database').catch(() => ({ status: 500 }))).status >= 400, true)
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
          if (when === 'after') assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).hosts, ['lodge.test', 'www.lodge.test'], 'whole')
          app = await bare({ base: app.base })
          assert.equal(w.code(), w.code())
          if (when === 'before') {
            assert.match((await w.page()).text, /Check this website/, 'a copy with no settings is setup mode again')
            assert.equal((await w.database(db.form)).status, 200)
          }
          assert.match((await w.page()).text, /Prepare the database/)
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
        assert.match((await w.page()).text, /Prepare the database/, 'the same browser carries on')
        assert.equal((await w.tables()).status, 200)
        assert.equal(Number((await db.d.q('select count(*) as n from mikro_orm_migrations'))[0].n), migrations())
      } finally { await app.stop(); await db.drop() }
    })

    // To the last step: the code, the database and the tables.
    async function untilAdministrator(app, db) {
      const w = wizard(app)
      await w.enter()
      await w.database(db.form)
      await w.tables()
      await w.bodies()
      return w
    }
    // A person signs in on /setup through the recovery file: no mail server needed.
    async function recoverOnSetup(app, b, email) {
      writeFileSync(path.join(app.shared, 'recover'), `${email}\n`, { mode: 0o600 })
      await b.submit(app, '/setup?email=skip', 'I made the file')
      await b.submit(app, '/setup?email=skip', 'Use the recovery code', { code: readFileSync(path.join(app.shared, 'recover-code'), 'utf8').split('\n')[0] })
    }
    const press = (email) => `Yes, make <!-- -->${email}<!-- --> the Administrator`
    const rows = async (db, table, where = '1 = 1') => Number((await db.d.q(`select count(*) as n from ${table} where ${where}`))[0].n)
    const ADMIN = 'a3d1c0de-0000-4000-8000-000000000001'

    test('the Administrator: the setup cookie opens nothing else, setup closes for good, and the code goes', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = await untilAdministrator(app, db)
        const page = (await w.page()).text
        assert.match(plain(page), /Step 6 of 7: Email for sign-in codes/)
        assert.match(page, /Skip for now/)
        // The cookie, sent to every page and action, opens none of them.
        const cookie = `akrogon_setup=${w.b.cookies.get('akrogon_setup').value}`
        for (const url of ['/backups', '/settings', '/updates', '/audit']) assert.match((await app.request('GET', url, { cookie })).text, /Sign in first/, url)
        const act = (page, file, name, jar = cookie) => app.request('POST', page, { host: 'lodge.test', origin: 'http://lodge.test', 'next-action': actionId(app.home, file, name), 'content-type': 'text/plain;charset=UTF-8', cookie: jar }, '[]')
        const refused = await act('/backups', 'src/app/backups/actions.ts', 'backupNow')
        assert.ok(refused.status >= 400, `backups ${refused.status} ${refused.text.slice(0, 300)}`)
        assert.ok((await act('/updates', 'src/app/updates/actions.ts', 'applyChanges')).status >= 400, 'database changes')
        assert.equal((await app.request('GET', '/api/backups/akrogon-20260101T000000000Z-0.0.6.ndjson.gz', { cookie })).status, 403)
        assert.equal(await rows(db, 'office_assignments'), 0)

        // Sign in and become the Administrator, from /setup.
        const email = 'person@example.org'
        assert.match((await w.page('/setup?email=skip')).text, /next\\*":\\*"\/setup\?email=skip/, 'the sign-in forms come back to the page where email was skipped')
        await recoverOnSetup(app, w.b, email)
        assert.match(plain((await w.page('/setup?email=skip')).text), /Step 7 of 7/)
        const body = await w.b.form(app, '/setup?email=skip', press(email))
        assert.equal((await w.b.post(app, '/setup?email=skip', body)).status, 200)
        assert.equal(await rows(db, 'office_assignments', `office_id = '${ADMIN}' and active_marker = 1`), 1)
        assert.equal(await rows(db, 'audit_entries', "action = 'office.administrator.first'"), 1)
        assert.equal(await rows(db, 'offices'), 23, 'the Administrator office and the 22 of the starting set')
        assert.equal(await rows(db, 'audit_entries', "action = 'office.defaults.added'"), 1)
        await assertStartingPermissions(assert, db.d)
        assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false, 'the code is deleted')
        assert.equal(statSync(path.join(app.shared, 'setup-done')).mode & 0o777, 0o600, 'the marker is private')
        assert.doesNotMatch(readFileSync(path.join(app.shared, 'setup-done'), 'utf8'), /[0-9a-f]{32}/, 'and holds no secret')
        // Closed: a stranger meets a 404, the signed-in Administrator a friendly page (a browser without JavaScript lands here).
        assert.equal((await app.request('GET', '/setup')).status, 404)
        assert.match((await w.page()).text, /Setup is finished/)
        // The same request that was refused for the cookie works for the Administrator.
        const settings = await w.b.get(app, '/settings')
        assert.doesNotMatch(settings.text, /Sign in first/)
        assert.match(settings.text, /Email is not set up/, 'the warning that email was skipped does not go away')
        const made = await act('/backups', 'src/app/backups/actions.ts', 'backupNow', [...w.b.cookies].map(([n, c]) => `${n}=${c.value}`).join('; '))
        assert.match(made.text, /akrogon-\d{8}T\d+Z-/, 'the same request makes a backup for the Administrator')
      } finally { await app.stop(); await db.drop() }
    })

    test('closed for good: an ended assignment does not reopen setup, and a forged cookie with a new code file opens nothing', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = await untilAdministrator(app, db)
        const email = 'first@example.org'
        await recoverOnSetup(app, w.b, email)
        const body = await w.b.form(app, '/setup?email=skip', press(email))
        assert.equal((await w.b.post(app, '/setup?email=skip', body)).status, 200)
        // The office is now empty, as when the Administrator's term ended.
        await db.d.q(`update office_assignments set active_marker = null, ended_at = ${db.d.ago(0)}`)
        assert.equal(await rows(db, 'office_assignments', 'active_marker = 1'), 0)
        // A person with the code file (it is put back by hand) and a cookie made from it, pressing the same button again.
        const code = 'ab'.repeat(16)
        writeFileSync(path.join(app.shared, 'setup-code.txt'), code + '\n', { mode: 0o600 })
        const expires = String(Date.now() + 3600_000)
        w.b.cookies.set('akrogon_setup', { value: `${expires}.${createHmac('sha256', code).update(`setup-session:${expires}`).digest('hex')}`, path: '/setup', attributes: {} })
        const again = await w.b.post(app, '/setup?email=skip', body)
        assert.equal(await rows(db, 'office_assignments', 'active_marker = 1'), 0, 'nobody became the Administrator')
        assert.equal(await rows(db, 'office_assignments'), 1)
        assert.doesNotMatch(again.text, /done":true/)
        assert.equal((await app.request('GET', '/setup', { cookie: `akrogon_setup=${w.b.cookies.get('akrogon_setup').value}` })).status, 404, 'setup is over')
        assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false, 'a stale code file is removed by the next visit')
      } finally { await app.stop(); await db.drop() }
    })

    test('closed by the marker: an emptied database does not reopen setup, a missing marker is written again, and deleting it by hand starts again', async () => {
      const db = await limited(server)
      const app = await bare()
      const marker = path.join(app.shared, 'setup-done')
      const code = path.join(app.shared, 'setup-code.txt')
      try {
        const w = await untilAdministrator(app, db)
        await recoverOnSetup(app, w.b, 'first@example.org')
        assert.equal((await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org')))).status, 200)
        assert.ok(existsSync(marker) && !existsSync(code))
        // An emptied database (or an older backup put back) says nobody was ever the Administrator, and the marker still closes setup. No code is made.
        await db.d.q('delete from office_assignments')
        assert.equal((await app.request('GET', '/setup')).status, 404)
        assert.equal(existsSync(code), false, 'no code is made while the marker exists')
        // The marker was lost but the database says closed: it is written again by the next visit.
        rmSync(marker)
        assert.equal((await app.request('GET', '/setup')).status, 200, 'the marker is gone and so is the proof: this is the deliberate way to start again')
        assert.ok(existsSync(code), 'and a new code is made')
      } finally { await app.stop(); await db.drop() }
    })

    test('a missing marker is written again when the database says setup is closed', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = await untilAdministrator(app, db)
        await recoverOnSetup(app, w.b, 'first@example.org')
        assert.equal((await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org')))).status, 200)
        await db.d.q(`update office_assignments set active_marker = null, ended_at = ${db.d.ago(0)}`) // an ended term still counts
        rmSync(path.join(app.shared, 'setup-done'))
        assert.equal((await app.request('GET', '/setup')).status, 404)
        assert.ok(existsSync(path.join(app.shared, 'setup-done')), 'written again')
        assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false)
      } finally { await app.stop(); await db.drop() }
    })

    // The first Administrator is committed, then the marker is written, then the code is deleted. A kill between any two leaves setup closed.
    for (const when of ['before', 'after']) {
      test(`killed ${when} the closing marker is written: setup is closed, and the next visit finishes the closing`, async () => {
        const db = await limited(server)
        let app = await bare(failpoint({ file: 'setup-done', when, action: 'kill' }))
        try {
          const w = await untilAdministrator(app, db)
          await recoverOnSetup(app, w.b, 'first@example.org')
          const body = await w.b.form(app, '/setup?email=skip', press('first@example.org'))
          await gone(w.b.post(app, '/setup?email=skip', body))
          await died(app)
          assert.equal(await rows(db, 'office_assignments', `office_id = '${ADMIN}' and active_marker = 1`), 1, 'the transaction had committed')
          assert.equal(await rows(db, 'offices'), 23, 'the Administrator and the 22 offices were committed together')
          assert.equal(existsSync(path.join(app.shared, 'setup-done')), when === 'after')
          assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), true, 'the code is deleted last')
          app = await bare({ base: app.base })
          assert.equal((await app.request('GET', '/setup')).status, 404)
          assert.equal((await app.request('GET', '/setup', { cookie: `akrogon_setup=${w.b.cookies.get('akrogon_setup').value}` })).status, 404)
          assert.ok(existsSync(path.join(app.shared, 'setup-done')), 'the marker is there')
          assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), false, 'and the code is gone')
        } finally { await app.stop(); await db.drop() }
      })
    }

    // The Administrator and the 22 offices are one transaction. A rule that makes the entry of the offices impossible fails it in the middle: neither exists, nothing is closed.
    test('failed in the middle of the first Administrator, there is neither an Administrator nor an office, and setup can be done again', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = await untilAdministrator(app, db)
        await recoverOnSetup(app, w.b, 'first@example.org')
        await db.d.q("alter table audit_entries add constraint no_defaults check (action <> 'office.defaults.added')")
        await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org'))).catch(() => {})
        assert.equal(await rows(db, 'office_assignments'), 0, 'no Administrator')
        assert.equal(await rows(db, 'offices'), 0, 'no office, not even the Administrator\'s')
        assert.equal(await rows(db, 'audit_entries', "action like 'office.%'"), 0, 'no entry')
        assert.equal(existsSync(path.join(app.shared, 'setup-done')), false, 'setup is not closed')
        assert.equal(existsSync(path.join(app.shared, 'setup-code.txt')), true, 'and its code is still there')
        await db.d.q('alter table audit_entries drop constraint no_defaults')
        assert.equal((await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org')))).status, 200)
        assert.equal(await rows(db, 'office_assignments', `office_id = '${ADMIN}' and active_marker = 1`), 1)
        assert.equal(await rows(db, 'offices'), 23)
      } finally { await app.stop(); await db.drop() }
    })

    // Every setup action, in every stage but its own, and with no cookie, changes nothing. The guard scan sees that each action reaches a guard, not the list of stages.
    test('every setup action is refused in every stage it is not for, and by anyone without the cookie', async () => {
      const db = await limited(server)
      const app = await bare()
      const other = await bare()
      try {
        const w = wizard(app)
        const stranger = new Browser()
        const snapshot = async () => JSON.stringify([
          existsSync(path.join(app.shared, 'config.json')) ? readFileSync(path.join(app.shared, 'config.json'), 'utf8') : null,
          Number((await db.d.q(`select count(*) as n from information_schema.tables where table_name = 'mikro_orm_migrations' and table_schema = ${db.d.postgres ? 'current_schema()' : 'database()'}`))[0].n),
          await rows(db, 'office_assignments').catch(() => 0),
          await rows(db, 'lodge_settings').catch(() => 0),
        ])
        const bodies = {}
        const outside = async (stageName, own) => { // every action but the stage's own, with the cookie; every action, without it
          const before = await snapshot()
          for (const [name, body] of Object.entries(bodies).filter(([name]) => name !== 'code')) { // the code form opens in every open stage: it is the way in
            const refused = (r) => r.status >= 400 || !r.text.includes('"done":true')
            if (name !== own) assert.ok(refused(await w.b.post(app, '/setup', body).catch(() => ({ status: 500, text: '' }))), `${name} in ${stageName} with the cookie`)
            assert.ok((await stranger.post(app, '/setup', body).catch(() => ({ status: 500, text: '' }))).status >= 400, `${name} in ${stageName} without the cookie`)
          }
          assert.equal(await snapshot(), before, `nothing changed in ${stageName}`)
        }
        // The forms are taken from this copy at each stage and kept: the code and the database form here, the others as the stages come.
        await stranger.get(app, '/setup') // makes the code
        bodies.code = await stranger.form(app, '/setup', 'Continue', { code: w.code() })
        await w.enter()
        bodies.database = await w.b.form(app, '/setup?step=database&address=lodge.test', 'Check the database and save', { address: 'lodge.test', ...db.form })
        await w.database(db.form)
        bodies.tables = await w.b.form(app, '/setup', 'Prepare the database')
        await outside('the tables stage', 'tables')
        await w.tables()
        bodies.bodies = await w.b.form(app, '/setup', 'Save and continue', ANSWER.lodge)
        await outside('the question of what it runs', 'bodies')
        await w.bodies()
        bodies.email = await w.b.form(app, '/setup', 'Send a test email and save', { host: '127.0.0.1', port: '1', user: 'u', password: 'p', from: 'a@example.org', to: 'b@example.org' })
        await outside('the Administrator stage', 'email')
        // The first stage, in a second copy that has made no forms of its own: the others' forms are sent to it.
        const v = wizard(other)
        await v.enter()
        const first = new Browser(); first.cookies = v.b.cookies
        for (const name of ['tables', 'bodies', 'email']) assert.ok(await first.post(other, '/setup', bodies[name]).then((r) => r.status >= 400 || !r.text.includes('"done":true'), () => true), `${name} in the first stage`)
        assert.equal(existsSync(path.join(other.shared, 'config.json')), false, 'nothing was saved in the first stage')
        // Closed: nothing at all, the code form included.
        await recoverOnSetup(app, w.b, 'first@example.org')
        assert.equal((await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org')))).status, 200)
        const closed = await snapshot()
        for (const [name, body] of Object.entries(bodies)) {
          assert.ok((await w.b.post(app, '/setup', body).then((r) => r.status >= 400 || !r.text.includes('"done":true'), () => true)), `${name} when closed`)
        }
        assert.equal(await snapshot(), closed)
      } finally { await other.stop(); await app.stop(); await db.drop() }
    })

    // The question after the tables (issue 123, part of 93). Each answer writes its rows; the Administrator made afterwards gets the starting set of each open body.
    for (const [run, lodgeRows, chapterRows, offices] of [['lodge', 1, 0, 23], ['chapter', 1, 1, 18], ['both', 1, 1, 40]]) {
      test(`the answer "${run}" writes the right rows, once, and the Administrator then gets the starting set of the open bodies`, async () => {
        const db = await limited(server)
        const app = await bare()
        try {
          const w = wizard(app)
          await w.enter(); await w.database(db.form); await w.tables()
          assert.match((await w.page()).text, /What does this installation run\? A lodge, a chapter, or a lodge and its chapter/)
          // The same page again with nothing chosen, or a name missing, changes nothing and says what is wrong.
          assert.doesNotMatch((await w.bodies({ run: 'sideways' })).text, /"done":true/)
          assert.doesNotMatch((await w.bodies({ ...ANSWER[run], ...(run === 'chapter' ? { chapterName: '' } : { lodgeName: '' }) })).text, /"done":true/)
          assert.equal(await rows(db, 'lodge_settings'), 0, 'nothing written by a refused answer')
          assert.match((await w.bodies(ANSWER[run])).text, /"done":true/)
          assert.equal(await rows(db, 'lodge_settings', 'slot = 1'), lodgeRows)
          assert.equal(await rows(db, 'lodge_settings', 'slot = 2'), chapterRows)
          assert.equal(await rows(db, 'lodge_settings', 'closed_at is not null'), run === 'chapter' ? 1 : 0, 'a chapter alone has a closed row for the lodge')
          assert.equal(await rows(db, 'lodge_settings', "slot = 1 and lodge_name = ''"), run === 'chapter' ? 1 : 0)
          assert.equal(await rows(db, 'installation_settings'), 1, 'the shared row once')
          assert.equal(await rows(db, 'installation_settings', "join_style = 'line'"), run === 'both' ? 1 : 0, 'the join style is kept only for both')
          assert.equal(await rows(db, 'audit_entries', "action = 'setup.bodies.saved' and body is null and actor_kind = 'setup-code'"), 1)
          assert.equal(await rows(db, 'audit_entries'), 1)
          // Asked once: the stage has moved on, and the same form is refused.
          assert.doesNotMatch((await w.bodies(ANSWER[run]).catch(() => ({ text: '' }))).text, /"done":true/)
          assert.equal(await rows(db, 'lodge_settings'), lodgeRows + chapterRows)
          await recoverOnSetup(app, w.b, 'first@example.org')
          assert.equal((await w.b.post(app, '/setup?email=skip', await w.b.form(app, '/setup?email=skip', press('first@example.org')))).status, 200)
          assert.equal(await rows(db, 'offices'), offices)
          assert.equal(await rows(db, 'offices', "body = 'lodge' and id <> '" + ADMIN + "'"), run === 'chapter' ? 0 : 22, 'a chapter alone has no lodge offices')
          assert.equal(await rows(db, 'offices', "body = 'chapter' and id <> '" + ADMIN + "'"), run === 'lodge' ? 0 : 17, 'the chapter\'s 17 offices, and none for a lodge alone')
          assert.equal(await rows(db, 'offices', "role = 'master' and body = 'lodge'"), run === 'chapter' ? 0 : 1, 'the lodge\'s head has its role')
          assert.equal(await rows(db, 'offices', "role = 'first-principal' and body = 'chapter'"), run === 'lodge' ? 0 : 1, 'the chapter\'s head has its role')
          assert.equal(await rows(db, 'offices', "role is null and id <> '" + ADMIN + "'"), 0, 'every office of the starting set has a role')
          // The settings of each open body read, whatever the answer: the time zone and the name come from the shared row and the defaults.
          for (const [body, name, open] of [['lodge', 'Lodge of Fidelity', run !== 'chapter'], ['chapter', 'Chapter of Fidelity', run !== 'lodge']]) {
            const page = await w.b.get(app, `/settings?body=${body}`)
            if (open) { assert.equal(page.status, 200); assert.match(page.text, new RegExp(name)); assert.match(page.text, /Europe\/London/) }
          }
        } finally { await app.stop(); await db.drop() }
      })
    }

    test('two people answering at once: one wins, the other is told, and the rows are whole', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const a = wizard(app), c = wizard(app)
        await a.enter(); await a.database(db.form); await a.tables(); await c.enter()
        // Both forms are fetched first, so that one finished request cannot take the other's form away.
        const forms = await Promise.all([[a, ANSWER.both], [c, ANSWER.chapter]].map(async ([w, answer]) => [w, await w.b.form(app, '/setup', 'Save and continue', answer)]))
        const answers = await Promise.all(forms.map(([w, body]) => w.b.post(app, '/setup', body)))
        assert.equal(answers.filter((r) => r.text.includes('"done":true')).length, 1, 'exactly one is done')
        assert.match(answers.find((r) => !r.text.includes('"done":true')).text, /Somebody else answered this a moment ago/)
        assert.equal(await rows(db, 'installation_settings'), 1)
        assert.equal(await rows(db, 'audit_entries', "action = 'setup.bodies.saved'"), 1)
        const n = await rows(db, 'lodge_settings')
        assert.ok(n === 1 || n === 2, 'whole: the rows of one answer')
      } finally { await app.stop(); await db.drop() }
    })

    test('two people press the button at once: one becomes the Administrator', async () => {
      const db = await limited(server)
      const app = await bare()
      try {
        const w = await untilAdministrator(app, db)
        const other = new Browser()
        other.cookies.set('akrogon_setup', w.b.cookies.get('akrogon_setup'))
        await recoverOnSetup(app, w.b, 'a@example.org')
        await recoverOnSetup(app, other, 'b@example.org')
        const forms = await Promise.all([[w.b, 'a@example.org'], [other, 'b@example.org']].map(async ([b, email]) => [b, await b.form(app, '/setup?email=skip', press(email))]))
        const answers = await Promise.all(forms.map(([b, body]) => b.post(app, '/setup?email=skip', body)))
        assert.equal(await rows(db, 'office_assignments', `office_id = '${ADMIN}'`), 1)
        assert.equal(answers.filter((r) => r.status === 200 && r.text.includes('"done":true')).length, 1)
      } finally { await app.stop(); await db.drop() }
    })

    test('email: the settings are tried with a real message, saved with every other key kept, used at once, and a failure saves nothing', async () => {
      const db = await limited(server)
      const smtp = await smtpServer()
      const app = await bare({ env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      try {
        const w = await untilAdministrator(app, db)
        const file = path.join(app.shared, 'config.json')
        writeFileSync(file, JSON.stringify({ ...configOf(app), custom: { keep: 'me' } }), { mode: 0o600 })
        const before = readFileSync(file, 'utf8')
        const form = { host: 'localhost', port: String(smtp.port), user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', to: 'me@example.org' }
        for (const [what, fields, expected] of [
          ['wrong password', { ...form, password: 'wrong-word' }, /refused the user name or password/],
          ['nothing listens', { ...form, port: '1' }, /could not reach the mail server/],
          ['a bad address', { ...form, from: 'not an address' }, /plain email address/],
          ['a bad port', { ...form, port: '99999' }, /port must be a number/],
        ]) {
          const answer = await w.b.submit(app, '/setup', 'Send a test email and save', fields)
          assert.match(answer.text, expected, `${what}: ${answer.text.match(/role="status"[^>]*>([^<]*)/)?.[1]}`)
          assert.ok(!answer.text.includes(smtp.password) && !answer.text.includes('wrong-word') && !app.log().includes(smtp.password), `${what}: no password shown`)
          assert.equal(readFileSync(file, 'utf8'), before, `${what}: nothing was saved`)
        }
        assert.equal(smtp.messages.length, 0)
        const saved = await w.b.submit(app, '/setup', 'Send a test email and save', form)
        assert.equal(saved.status, 200)
        assert.equal(smtp.sentTo('me@example.org'), 1)
        assert.ok(smtp.messages.every((m) => m.secure))
        const { smtp: kept, ...rest } = JSON.parse(readFileSync(file, 'utf8'))
        assert.deepEqual(rest, JSON.parse(before), 'every other key is as it was, the unknown one too')
        assert.deepEqual(kept, { host: 'localhost', port: smtp.port, user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', testRecipient: 'me@example.org' })
        assert.equal(statSync(file).mode & 0o777, 0o600)
        assert.ok(!saved.text.includes(smtp.password) && !app.log().includes(smtp.password))
        // Used at once, without a restart: the next page offers the email sign-in, and a code arrives.
        assert.match(plain((await w.page()).text), /Step 7 of 7/)
        const email = 'person@example.org'
        await w.b.submit(app, '/setup', 'Send me a code', { email })
        await w.b.submit(app, '/setup', 'Sign in', { code: smtp.codeFor(email) })
        const body = await w.b.form(app, '/setup', press(email))
        assert.equal((await w.b.post(app, '/setup', body)).status, 200)
        assert.equal(await rows(db, 'office_assignments', 'active_marker = 1'), 1)
        assert.doesNotMatch((await w.b.get(app, '/settings')).text, /Email is not set up/)
      } finally { await app.stop(); smtp.close(); await db.drop() }
    })

    test('email: setup closing while the test message is on its way saves nothing', async () => {
      const db = await limited(server)
      const smtp = await smtpServer()
      const app = await bare({ env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      try {
        const w = await untilAdministrator(app, db)
        const file = path.join(app.shared, 'config.json')
        const before = readFileSync(file, 'utf8')
        const body = await w.b.form(app, '/setup', 'Send a test email and save', { host: 'localhost', port: String(smtp.port), user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', to: 'me@example.org' })
        smtp.hold()
        const pending = w.b.post(app, '/setup', body)
        for (let i = 0; i < 100 && !smtp.messages.length; i++) await sleep(100)
        assert.equal(smtp.messages.length, 1, 'the message reached the mail server, which has not answered')
        await makeAdministrator(db.d, 'someone@example.org') // the first Administrator, made in another tab
        smtp.release()
        const answer = await pending
        assert.ok(answer.status >= 400 || !answer.text.includes('"done":true'))
        assert.equal(readFileSync(file, 'utf8'), before, 'config.json is unchanged')
      } finally { smtp.release(); await app.stop(); smtp.close(); await db.drop() }
    })

    test('email: a certificate the host does not trust is refused with a plain message', async () => {
      const db = await limited(server)
      const smtp = await smtpServer()
      const app = await bare() // does not trust the test certificate
      try {
        const w = await untilAdministrator(app, db)
        const before = readFileSync(path.join(app.shared, 'config.json'), 'utf8')
        const answer = await w.b.submit(app, '/setup', 'Send a test email and save', { host: 'localhost', port: String(smtp.port), user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', to: 'me@example.org' })
        assert.match(answer.text, /secure connection to the mail server failed|could not reach the mail server/)
        assert.equal(readFileSync(path.join(app.shared, 'config.json'), 'utf8'), before)
      } finally { await app.stop(); smtp.close(); await db.drop() }
    })

    for (const when of ['before', 'after']) {
      test(`email: killed ${when} the settings file is replaced, it is the old file or the new one, whole`, async () => {
        const db = await limited(server)
        const smtp = await smtpServer()
        const env = { NODE_EXTRA_CA_CERTS: smtp.certificate }
        let app = await bare({ env })
        try {
          const w = await untilAdministrator(app, db)
          const file = path.join(app.shared, 'config.json')
          const old = readFileSync(file, 'utf8')
          await app.stop({ keep: true })
          const kill = failpoint({ file: 'config.json', when, action: 'kill' })
          app = await bare({ base: app.base, preload: kill.preload, env: { ...env, ...kill.env } })
          await gone(w.b.submit(app, '/setup', 'Send a test email and save', { host: 'localhost', port: String(smtp.port), user: smtp.user, password: smtp.password, from: 'lodge@lodge.test', to: 'me@example.org' }))
          await died(app)
          if (when === 'before') assert.equal(readFileSync(file, 'utf8'), old)
          else assert.equal(JSON.parse(readFileSync(file, 'utf8')).smtp.host, 'localhost')
          assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).hosts, ['lodge.test', 'www.lodge.test'])
          app = await bare({ base: app.base, env })
          assert.equal((await w.page()).status, 200, 'the wizard goes on')
        } finally { await app.stop(); smtp.close(); await db.drop() }
      })
    }

    test('database changes that wait (after an older backup was restored) are applied from /updates by the Administrator, with a session alone', async () => {
      const d = await ownDatabase(server, 'apply')
      const app = await startApp({ database: d.database })
      try {
        assert.equal((await app.act(1)).status, 200) // the tables
        const names = (await d.q('select name from mikro_orm_migrations')).map((r) => r.name)
        await makeAdministrator(d, 'admin@example.org')
        const admin = browser(app), other = browser(app)
        await recover(app, admin, 'admin@example.org')
        await recover(app, other, 'other@example.org') // signed in, holds no office
        // What an older backup leaves: one migration not applied, and its table not there.
        await d.q('drop table jobs')
        await d.q("delete from mikro_orm_migrations where name like '%\\_jobs'")
        const page = (await admin.get('/updates')).text
        assert.match(page.replaceAll('<!-- -->', ''), /\d+ database changes? (is|are) waiting/)
        assert.match(plain(page), /1 database change is waiting/)
        assert.doesNotMatch((await other.get('/updates')).text, /waiting/, 'a person without the office is not offered it')
        // Refused when pressed by that person, with the Administrator's own form.
        assert.ok((await other.submit('/updates', 'Apply the database changes', {}, { from: admin, refusal: true })).status >= 400)
        assert.equal(Number((await d.q('select count(*) as n from mikro_orm_migrations'))[0].n), names.length - 1)
        // Pressed by the Administrator: a backup first, then the change, then the site is open again.
        const done = await admin.submit('/updates', 'Apply the database changes')
        assert.match(done.text, /done":true/)
        assert.deepEqual((await d.q('select name from mikro_orm_migrations')).map((r) => r.name).sort(), names.sort())
        assert.equal(existsSync(path.join(app.shared, 'maintenance.json')), false)
        assert.ok(readdirSync(path.join(app.shared, 'backups')).length >= 1, 'the backup was made first')
        assert.doesNotMatch((await admin.get('/updates')).text.replaceAll('<!-- -->', ''), /\d+ database changes? (is|are) waiting/)
      } finally { await app.stop(); await d.drop() }
    })

    test('with the migration of the Master Elect tables not applied yet (an update just installed), the Administrators reach the Updates page and apply it, the deputy cannot, and a seat keeps what it grants', async () => {
      const d = await ownDatabase(server, 'pending_elect')
      const app = await startApp({ database: d.database })
      try {
        assert.equal((await app.act(1)).status, 200) // the tables, all migrations
        const names = (await d.q('select name from mikro_orm_migrations')).map((r) => r.name)
        // The state of the site before the last migrations, made by their own down(): the head key and the Master Elect's tables, then the meetings, are not there.
        const folder = new URL(`../src/migrations/${server.server === 'postgres' ? 'postgres' : 'mysql'}/`, import.meta.url)
        const file = readdirSync(folder).find((name) => name.endsWith('_elect_tables.ts'))
        const source = readFileSync(new URL(file, folder), 'utf8')
        for (const [, sql] of source.slice(source.indexOf('down()')).matchAll(/addSql\(`((?:\\.|[^`\\])*)`\)/g)) await d.q(sql.replaceAll('\\`', '`').replace(/;$/, ''))
        await d.q("delete from mikro_orm_migrations where name like '%\\_elect_tables'")
        await downgradeMeetings((sql) => d.q(sql), server.server === 'postgres') // older than the elect migration, newer than the bodies
        for (const ending of ['_shared_settings.ts', '_bodies.ts']) { // the newest first: two migrations are pending
          const file = readdirSync(folder).find((name) => name.endsWith(ending))
          const source = readFileSync(new URL(file, folder), 'utf8')
          for (const [, sql] of source.slice(source.indexOf('down()')).matchAll(/addSql\(`((?:\\.|[^`\\])*)`\)/g)) await d.q(sql.replaceAll('\\`', '`').replace(/;$/, ''))
          await d.q(`delete from mikro_orm_migrations where name like '%\\${ending.slice(0, -3)}'`)
        }
        const person = async (email) => { const id = randomUUID(); await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [id, email]); return id }
        const seat = (user, office, capacity, number) => d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) values (?, ?, ?, ?, ?, ${d.ago(0)}, 1)`, [randomUUID(), office, user, capacity, number])
        const office = async (name, ...permissions) => {
          const id = randomUUID()
          await d.q(`insert into offices (id, name, created_at) values (?, ?, ${d.ago(0)})`, [id, name])
          for (const permission of permissions) await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, 'holder', permission])
          return id
        }
        await makeAdministrator(d, 'first@example.org')
        await seat(await person('second@example.org'), ADMIN_OFFICE, 'holder', 2)
        await seat(await person('deputy@example.org'), ADMIN_OFFICE, 'deputy', 1)
        await seat((await d.q('select id from users where email = ?', ['second@example.org']))[0].id, await office('Secretary', 'settings.view'), 'holder', 1) // an Administrator who also holds a lodge seat
        await seat(await person('clerk@example.org'), await office('Clerk', 'updates.manage'), 'holder', 1)
        const people = {}
        for (const who of ['first', 'second', 'deputy', 'clerk']) { people[who] = browser(app); await recover(app, people[who], `${who}@example.org`) }
        const waiting = async (who) => /2 database changes are waiting/.test(plain((await people[who].get('/updates')).text))
        assert.deepEqual([await waiting('first'), await waiting('second')], [true, true], 'both Administrators are offered the change, the one with a lodge seat too')
        assert.deepEqual([await waiting('deputy'), await waiting('clerk')], [false, false], 'the deputy has nothing fixed, and the clerk\'s seat grants updates.manage only')
        assert.equal((await people.clerk.get('/updates')).status, 200, 'what the seat really grants is kept')
        for (const who of ['deputy', 'clerk']) assert.ok((await people[who].submit('/updates', 'Apply the database changes', {}, { from: people.first, refusal: true })).status >= 400, who)
        assert.equal(Number((await d.q('select count(*) as n from mikro_orm_migrations'))[0].n), names.length - 2, 'nothing was applied by those who may not')
        // Pressed by the Administrator who also holds a lodge seat: the app's own action, a backup first.
        assert.match((await people.second.submit('/updates', 'Apply the database changes')).text, /done":true/)
        assert.deepEqual((await d.q('select name from mikro_orm_migrations')).map((r) => r.name).sort(), names.sort())
        assert.ok((await d.q('select head_marker from offices')).every((r) => r.head_marker === null), 'the column is there')
        for (const who of ['first', 'second', 'deputy', 'clerk']) assert.equal((await people[who].get('/home')).status, 200, who)
        assert.deepEqual([await waiting('first'), await waiting('second')], [false, false])
        assert.equal((await people.clerk.get('/updates')).status, 200)
      } finally { await app.stop(); await d.drop() }
    })

    test('the database server that accepts a connection and never answers is given up on', { timeout: 60_000 }, async () => {
      const silent = net.createServer(() => {})
      await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve))
      const app = await bare()
      try {
        const w = wizard(app)
        await w.enter()
        const started = Date.now()
        const answer = await w.database({ server: server.server === 'postgres' ? 'postgres' : 'mysql', host: '127.0.0.1', port: String(silent.address().port), dbname: 'x', user: 'x', password: 'x' })
        assert.match(answer.text, /did not answer in time|could not reach|could not use/)
        assert.ok(Date.now() - started < 30_000)
        assert.equal(existsSync(path.join(app.shared, 'config.json')), false)
      } finally { silent.close(); await app.stop() }
    })
  })
}
