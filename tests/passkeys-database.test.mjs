// Passkeys (#147): the list, naming, removal, the recent-code rule, ownership, the audit entries, and erasure, on a built release and a real database.
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT RUN yet: the heavy slot was taken when this was written. The browser's own steps (navigator.credentials) and the two script-called
// actions (begin, finish) cannot be posted by this harness; the checks of the signature, the challenge, the origin and the flags are in tests/webauthn.test.mjs, and the counter rule too.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser, mailSettings, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('passkey tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (who) => `${who}-${Math.random().toString(36).slice(2, 7)}@example.org`

for (const server of databases) {
  describe(`passkeys on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const signIn = async (email) => { await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); const b = browser(app); await b.signIn(smtp, email); return b }
    const give = async (email, name) => {
      const id = randomUUID()
      await d.q(`insert into passkeys (id, user_id, credential_id, public_key, alg, sign_count, backup_eligible, name, created_at) select ?, id, ?, 'AA', -7, 0, ${d.postgres ? 'false' : '0'}, ?, ${d.ago(0)} from users where email = ?`, [id, randomUUID().replace(/-/g, ''), name, email])
      return id
    }
    const names = async (email) => (await d.q('select p.name as n from passkeys p join users u on u.id = p.user_id where u.email = ? order by p.name', [email])).map((r) => r.n)
    const entries = async (action) => Number((await d.q('select count(*) as n from audit_entries where action = ?', [action]))[0].n)

    before(async () => {
      d = await ownDatabase(server, 'passkeys')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      assert.equal((await app.act(1)).status, 200)
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('a stranger sees no passkeys, and a person sees only their own, with no key material on the page', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signIn(ea), b = await signIn(eb)
      assert.match((await a.get('/account/sessions')).text, /You have no passkey yet/)
      const mine = await give(ea, 'Work laptop'); await give(eb, 'Their phone')
      const page = (await a.get('/account/sessions')).text
      assert.match(page, /Work laptop/); assert.doesNotMatch(page, /Their phone/)
      for (const secret of ['public_key', 'credential', 'AA"']) assert.ok(!page.includes(secret))
      assert.ok(mine)
      assert.doesNotMatch((await browser(app).get('/account/sessions')).text, /Work laptop/)
      assert.ok(b)
    })

    test('renaming changes only the own passkey, writes one entry, and an unchanged or foreign id writes nothing', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signIn(ea), b = await signIn(eb)
      const mine = await give(ea, 'Alpha'), theirs = await give(eb, 'Beta')
      const before = await entries('auth.passkey.renamed')
      await a.submit('/account/sessions', 'New name for Alpha', { id: mine, name: 'Alpha 2' })
      assert.deepEqual(await names(ea), ['Alpha 2'])
      assert.equal(await entries('auth.passkey.renamed'), before + 1)
      await a.submit('/account/sessions', 'New name for Alpha 2', { id: theirs, name: 'Taken' })
      assert.deepEqual(await names(eb), ['Beta'], "another person's passkey is not renamed")
      await a.submit('/account/sessions', 'New name for Alpha 2', { id: mine, name: 'Alpha 2' })
      assert.equal(await entries('auth.passkey.renamed'), before + 1, 'no change, no entry')
      for (const bad of ['', ' ', 'x'.repeat(61), 'tab\there']) await a.submit('/account/sessions', 'New name for Alpha 2', { id: mine, name: bad })
      assert.deepEqual(await names(ea), ['Alpha 2'], 'invalid names change nothing')
      assert.ok(b)
    })

    test('removing needs a code from the last 15 minutes and touches only the own passkey; the entry has no key material', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signIn(ea); await signIn(eb)
      const mine = await give(ea, 'Gamma'), theirs = await give(eb, 'Delta')
      await d.q(`update sessions set created_at = ${d.ago(20 * 60)} where user_id in (select id from users where email = ?)`, [ea])
      await a.submit('/account/sessions', 'Remove Gamma', { id: mine }, { refusal: true })
      assert.deepEqual(await names(ea), ['Gamma'], 'a code entered 20 minutes ago is not recent')
      await d.q(`update sessions set created_at = ${d.ago(0)} where user_id in (select id from users where email = ?)`, [ea])
      await a.submit('/account/sessions', 'Remove Gamma', { id: theirs }) // the form is Gamma's, the id is another person's
      assert.deepEqual(await names(eb), ['Delta'])
      await a.submit('/account/sessions', 'Remove Gamma', { id: mine })
      assert.deepEqual(await names(ea), [])
      const [entry] = await d.q("select changes, record_id, actor_name from audit_entries where action = 'auth.passkey.removed' and record_id = ?", [mine])
      assert.ok(entry); assert.equal(entry.changes, null)
    })

    test('a session that a passkey started cannot remove a passkey, even when it is new; a code session can', async () => {
      const ea = unique('a'); const a = await signIn(ea)
      const mine = await give(ea, 'Epsilon')
      await d.q("update sessions set method = 'passkey' where user_id in (select id from users where email = ?)", [ea])
      await a.submit('/account/sessions', 'Remove Epsilon', { id: mine }, { refusal: true })
      assert.deepEqual(await names(ea), ['Epsilon'], 'a passkey sign-in is not a recent code')
      const page = (await a.get('/account/sessions')).text
      assert.match(page, /This browser/); assert.doesNotMatch(page, /1970/, 'a passkey session is listed with its real start')
      await d.q("update sessions set method = 'code' where user_id in (select id from users where email = ?)", [ea])
      await a.submit('/account/sessions', 'Remove Epsilon', { id: mine })
      assert.deepEqual(await names(ea), [])
    })

  })
}
