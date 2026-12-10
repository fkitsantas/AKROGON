// The connection of an office's mailbox (issue 86, step 1) on a real database: the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the heavy slot was taken): if a test fails, read the first failure before
// judging the code or the test. The cross-body refusals of every function are in tests/bodies-database.test.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { unsealWith } from '../src/platform/seal.ts'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('mailbox tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const PASSWORD = 'Correct-Horse-9 battery'
for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`mailboxes on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2); A = await w.administrator() })
    after(async () => { await w?.close() })

    const form = (extra = {}) => ({ address: `Secretary${++n}@Lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'secretary', password: PASSWORD, ...extra })
    const row = async (id) => (await w.d.q('select * from mailboxes where id = ?', [id]))[0]
    const entries = (id) => w.d.q('select action, changes, record_id, body from audit_entries where record_id = ? order by created_at', [id])
    const clean = () => w.d.q('delete from mailboxes')

    test('the Administrator connects the Secretary\'s mailbox: the password is sealed, opens only with the lodge\'s key and that row, and is in no view and no history entry', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      const saved = await row(id)
      assert.match(saved.address, /^secretary\d+@lodge\.example\.org$/, 'lower-cased')
      assert.match(saved.credential, /^v1\.1\./)
      assert.ok(!saved.credential.includes(PASSWORD))
      const keys = JSON.parse(readFileSync(path.join(w.shared, 'keys.json'), 'utf8')).credentials
      assert.equal(unsealWith(keys, `mailboxes:${id}:credential`, saved.credential), PASSWORD)
      assert.throws(() => unsealWith(keys, `mailboxes:${office}:credential`, saved.credential), { message: 'SEAL_BAD' }, 'bound to its row')
      const list = await w.ok(A.session, 'listMailboxes', office)
      assert.equal(list.length, 1)
      assert.equal(list[0].passwordSaved, true)
      assert.ok(!JSON.stringify(list).includes(PASSWORD) && !JSON.stringify(list).includes('v1.'), 'the view carries no password and no sealed value')
      const history = await entries(id)
      assert.deepEqual(history.map((e) => [e.action, e.body]), [['mailbox.connected', 'lodge']])
      assert.ok(!JSON.stringify(history).includes(PASSWORD) && !JSON.stringify(history).toLowerCase().includes('example.org'), 'no password, address or host in the history')
    })

    test('an officer who holds mailbox.connect in the body may connect; one who does not, or whose right is taken away, may not', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.connect'] })
      const S = await w.holder(office)
      await w.ok(S.session, 'connectMailbox', office, form())
      const other = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      assert.equal(await w.refused(other.session, 'connectMailbox', office, form()), 'FORBIDDEN')
      assert.equal(await w.refused(other.session, 'listMailboxes', office), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'listMailboxes', office), 'FORBIDDEN')
      await w.d.q('delete from office_permissions where office_id = ?', [office])
      assert.equal(await w.refused(S.session, 'connectMailbox', office, form()), 'FORBIDDEN', 'read again on every call')
      assert.equal(await w.count('mailboxes'), 1)
    })

    test('the chapter\'s officer cannot touch the lodge\'s mailbox, and is told it does not exist', async () => {
      await clean()
      const lodgeOffice = await w.office(`Lodge Secretary ${++n}`), chapterOffice = await w.office(`Scribe ${++n}`, { body: 'chapter', permissions: ['mailbox.connect'] })
      const { id } = await w.ok(A.session, 'connectMailbox', lodgeOffice, form())
      const C = await w.holder(chapterOffice)
      assert.equal(await w.refused(C.session, 'connectMailbox', lodgeOffice, form()), 'NOT_FOUND')
      assert.equal(await w.refused(C.session, 'replaceMailboxPassword', id, { password: 'x' }), 'NOT_FOUND')
      assert.equal(await w.refused(C.session, 'removeMailbox', id), 'NOT_FOUND')
      assert.equal(await w.refused(C.session, 'replaceMailboxPassword', '00000000-0000-4000-8000-000000000000', { password: 'x' }), 'NOT_FOUND', 'the same words as for an id that does not exist')
      assert.equal(await w.refused(A.session, 'connectMailbox', '00000000-0000-4000-8000-000000000001', form()), 'NOT_FOUND')
    })

    test('the form is checked: a bad address, host, port or password is refused and nothing is written', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      for (const bad of [{ address: 'nobody' }, { imapHost: 'localhost' }, { smtpHost: '10.0.0.5' }, { imapHost: 'imap://mail.example.org' }, { imapPort: '0' }, { smtpPort: '70000' }, { username: '' }, { password: '' }, { password: 'a\nb' }]) {
        assert.equal(await w.refused(A.session, 'connectMailbox', office, form(bad)), 'BAD_INPUT', JSON.stringify(bad).replace(PASSWORD, '-'))
      }
      assert.equal(await w.count('mailboxes'), 0)
      assert.equal(await w.count('audit_entries where action like ?', ['mailbox.%']), 0)
    })

    test('the same address twice is EXISTS, and an office keeps at most five', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const first = form()
      await w.ok(A.session, 'connectMailbox', office, first)
      assert.equal(await w.refused(A.session, 'connectMailbox', office, { ...first, address: first.address.toUpperCase() }), 'EXISTS')
      for (let i = 0; i < 4; i++) await w.ok(A.session, 'connectMailbox', office, form())
      assert.equal(await w.refused(A.session, 'connectMailbox', office, form()), 'TOO_MANY')
      assert.equal(await w.count('mailboxes where office_id = ?', [office]), 5)
    })

    test('replacing the password seals a new value, writes an entry without it, and an archived office refuses', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      const before_ = (await row(id)).credential
      await w.ok(A.session, 'replaceMailboxPassword', id, { password: 'A different one' })
      const after_ = (await row(id)).credential
      assert.notEqual(after_, before_)
      const keys = JSON.parse(readFileSync(path.join(w.shared, 'keys.json'), 'utf8')).credentials
      assert.equal(unsealWith(keys, `mailboxes:${id}:credential`, after_), 'A different one')
      assert.equal(await w.refused(A.session, 'replaceMailboxPassword', id, { password: '' }), 'BAD_INPUT')
      assert.equal((await row(id)).credential, after_, 'a refused change leaves it')
      assert.deepEqual((await entries(id)).map((e) => e.action), ['mailbox.connected', 'mailbox.password.replaced'])
      assert.ok(!JSON.stringify(await entries(id)).includes('different'))
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)} where id = ?`, [office])
      assert.equal(await w.refused(A.session, 'replaceMailboxPassword', id, { password: 'x' }), 'ARCHIVED')
    })

    test('pausing and starting again name the state they expect, and removing deletes the row with its sealed password', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      await w.ok(A.session, 'setMailboxPaused', id, true)
      assert.equal((await row(id)).status, 'paused')
      assert.equal(await w.refused(A.session, 'setMailboxPaused', id, true), 'UNCHANGED')
      await w.ok(A.session, 'setMailboxPaused', id, false)
      assert.equal((await row(id)).status, 'active')
      await w.ok(A.session, 'removeMailbox', id)
      assert.equal(await row(id), undefined)
      assert.deepEqual((await entries(id)).map((e) => e.action), ['mailbox.connected', 'mailbox.paused', 'mailbox.resumed', 'mailbox.removed'])
    })

    test('two people connecting the same address at once: one wins, the other is told EXISTS or CHANGED, and one row remains', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.connect'] })
      const S = await w.holder(office), input = form()
      const answers = await Promise.all([0, 1].map((i) => w.call(i, S.session, 'connectMailbox', office, input)))
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers.map((a) => a.ok || a.error.code)))
      assert.ok(answers.filter((a) => !a.ok).every((a) => ['EXISTS', 'CHANGED'].includes(a.error.code)))
      assert.equal(await w.count('mailboxes where office_id = ?', [office]), 1)
    })

    test('Test connection needs the right, says only a fixed word, refuses a name that points at this computer, and says when the saved password cannot be read', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.connect'] })
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      const stranger = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      assert.equal(await w.refused(stranger.session, 'testMailbox', id), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'testMailbox', id), 'FORBIDDEN')
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [id]) // a form never allows it; a row edited by hand must still be refused at connection time
      assert.deepEqual(await w.ok(A.session, 'testMailbox', id), { smtp: 'HOST_PRIVATE' })
      await w.d.q("update mailboxes set credential = 'v1.1.x' where id = ?", [id])
      assert.deepEqual(await w.ok(A.session, 'testMailbox', id), { smtp: 'UNREADABLE' })
    })
  })
}
