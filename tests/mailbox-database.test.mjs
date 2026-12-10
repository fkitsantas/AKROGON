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
      const office = await w.office(`Secretary ${++n}`), entries = await w.count('audit_entries where action like ?', ['mailbox.%']) // earlier tests wrote theirs
      for (const bad of [{ address: 'nobody' }, { imapHost: 'localhost' }, { smtpHost: '10.0.0.5' }, { imapHost: 'imap://mail.example.org' }, { imapPort: '143' }, { smtpPort: '25' }, { smtpPort: '993' }, { username: '' }, { password: '' }, { password: 'a\nb' }]) {
        assert.equal(await w.refused(A.session, 'connectMailbox', office, form(bad)), 'BAD_INPUT', JSON.stringify(bad).replace(PASSWORD, '-'))
      }
      assert.equal(await w.count('mailboxes'), 0)
      assert.equal(await w.count('audit_entries where action like ?', ['mailbox.%']), entries)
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
      await w.d.q("update mailboxes set smtp_host = 'localhost', imap_host = 'localhost' where id = ?", [id]) // a form never allows it; a row edited by hand must still be refused at connection time
      assert.deepEqual(await w.ok(A.session, 'testMailbox', id), { smtp: 'HOST_PRIVATE', imap: 'HOST_PRIVATE' })
      await w.d.q("update mailboxes set credential = 'v1.1.x', last_tested_at = null where id = ?", [id]) // the wait of 30 seconds is tested below
      assert.deepEqual(await w.ok(A.session, 'testMailbox', id), { smtp: 'UNREADABLE', imap: 'UNREADABLE' })
    })

    test('Test connection is allowed once in 30 seconds for a mailbox, and of two at once only one is let through', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      await w.d.q("update mailboxes set smtp_host = 'localhost', imap_host = 'localhost' where id = ?", [id]) // answers HOST_PRIVATE at once, with no network
      const answers = await Promise.all([0, 1].map((i) => w.call(i, A.session, 'testMailbox', id)))
      assert.deepEqual(answers.map((a) => a.ok ? a.result.smtp : a.error.code).sort(), ['HOST_PRIVATE', 'WAIT'])
      assert.equal(await w.refused(A.session, 'testMailbox', id), 'WAIT')
      await w.d.q(`update mailboxes set last_tested_at = ${w.d.ago(31)} where id = ?`, [id])
      assert.deepEqual(await w.ok(A.session, 'testMailbox', id), { smtp: 'HOST_PRIVATE', imap: 'HOST_PRIVATE' }, 'after the wait it is allowed again')
    })

    test('an archived office\'s mailbox can still be paused and removed, and nothing else', async () => {
      await clean()
      const office = await w.office(`Secretary ${++n}`)
      const { id } = await w.ok(A.session, 'connectMailbox', office, form())
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)} where id = ?`, [office])
      assert.equal(await w.refused(A.session, 'connectMailbox', office, form()), 'ARCHIVED')
      assert.equal(await w.refused(A.session, 'replaceMailboxPassword', id, { password: 'x' }), 'ARCHIVED')
      await w.ok(A.session, 'setMailboxPaused', id, true)
      assert.equal((await row(id)).status, 'paused')
      await w.ok(A.session, 'removeMailbox', id)
      assert.equal(await row(id), undefined)
    })

    // Sharing (step 3). `owner` holds mailbox.manage in the Secretary's office; the Assistant's office is the grantee.
    async function shared() {
      await clean()
      await w.d.q('delete from mailbox_grants')
      const secretary = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.manage', 'mailbox.connect'] }), assistant = await w.office(`Assistant ${++n}`)
      const S = await w.holder(secretary), AS = await w.holder(assistant, { minutes: 1 })
      const { id } = await w.ok(S.session, 'connectMailbox', secretary, form())
      return { secretary, assistant, S, AS, id }
    }
    const grants = (id) => w.d.q('select office_id, level, active_marker from mailbox_grants where mailbox_id = ? order by created_at', [id])

    test('the manager gives, changes and ends a level; the history names ids and levels only; the Assistant sees the mailbox only while the grant lasts, and only as far as its level', async () => {
      const x = await shared()
      assert.equal(await w.refused(x.AS.session, 'requireMailbox', x.id, 1), 'NOT_FOUND', 'no level yet: the same words as for no such mailbox')
      await w.ok(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 2 })
      assert.equal((await w.ok(x.AS.session, 'requireMailbox', x.id, 2)).level, 2)
      assert.equal(await w.refused(x.AS.session, 'requireMailbox', x.id, 3), 'FORBIDDEN')
      assert.equal(await w.refused(x.AS.session, 'listGrants', x.id), 'FORBIDDEN', 'the Assistant does not see who else has a level')
      assert.equal(await w.refused(x.AS.session, 'grantMailbox', x.id, { office: x.assistant, level: 3 }), 'FORBIDDEN', 'a grantee cannot raise its own level')
      assert.equal(await w.refused(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 2 }), 'UNCHANGED')
      await w.ok(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 3 })
      assert.deepEqual((await grants(x.id)).map((g) => [g.office_id, g.level]), [[x.assistant, 3]], 'one live grant, changed in place')
      assert.equal((await w.ok(x.S.session, 'listGrants', x.id))[0].level, 3)
      await w.ok(x.S.session, 'endGrant', x.id, x.assistant)
      assert.equal(await w.refused(x.AS.session, 'requireMailbox', x.id, 1), 'NOT_FOUND', 'the next call is refused')
      assert.equal((await grants(x.id))[0].active_marker, null)
      const history = await entries(x.id)
      assert.deepEqual(history.map((e) => e.action), ['mailbox.connected', 'mailbox.granted', 'mailbox.granted', 'mailbox.grant.ended'])
      assert.ok(!JSON.stringify(history).toLowerCase().includes('example.org'))
      await w.ok(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 1 }) // a new grant after an ended one
      assert.equal(await w.count('mailbox_grants where mailbox_id = ?', [x.id]), 2, 'the ended one stays as history')
    })

    test('granting needs a sign-in from the last 15 minutes, a level 1 to 3, an office of the same body, one that is not archived, and not the owning office itself', async () => {
      const x = await shared()
      const other = await w.office(`Other ${++n}`, { body: 'chapter' }), archived = await w.office(`Archived ${++n}`)
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)} where id = ?`, [archived])
      for (const [input, code] of [[{ office: x.assistant, level: 0 }, 'BAD_INPUT'], [{ office: x.assistant, level: 4 }, 'BAD_INPUT'], [{ office: x.assistant, level: 'x' }, 'BAD_INPUT'], [{ office: x.secretary, level: 1 }, 'BAD_INPUT'], [{ office: other, level: 1 }, 'OTHER_BODY'], [{ office: archived, level: 1 }, 'ARCHIVED'], [{ office: 'nope', level: 1 }, 'NOT_FOUND']]) {
        assert.equal(await w.refused(x.S.session, 'grantMailbox', x.id, input), code, JSON.stringify(input))
      }
      const user = await w.user(), stale = { session: await w.session(user, 20) } // a second holder of the same office, signed in 20 minutes ago
      await w.assign(x.secretary, user, { seat: 2 })
      assert.equal(await w.refused(stale.session, 'grantMailbox', x.id, { office: x.assistant, level: 1 }), 'SIGN_IN_AGAIN')
      assert.equal(await w.count('mailbox_grants where mailbox_id = ?', [x.id]), 0)
    })

    test('a grant to an office that is archived stands still and gives nothing, and comes back with the office; ending the holder\'s right ends the access at once', async () => {
      const x = await shared()
      await w.ok(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 2 })
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)} where id = ?`, [x.assistant])
      assert.equal(await w.refused(x.AS.session, 'requireMailbox', x.id, 1), 'NOT_FOUND')
      await w.d.q('update offices set archived_at = null where id = ?', [x.assistant])
      assert.equal((await w.ok(x.AS.session, 'requireMailbox', x.id, 1)).level, 2)
      await w.d.q('delete from office_permissions where office_id = ?', [x.secretary])
      assert.equal(await w.refused(x.S.session, 'listGrants', x.id), 'NOT_FOUND', 'the manager lost the right: no level at all now')
      assert.equal((await w.ok(x.AS.session, 'requireMailbox', x.id, 1)).level, 2, 'the grant is the owner office\'s act and stands')
    })

    test('the Administrator and the chapter\'s officers have no level in the lodge\'s mailbox, and removing the mailbox removes what was shared', async () => {
      const x = await shared()
      await w.ok(x.S.session, 'grantMailbox', x.id, { office: x.assistant, level: 3 })
      const C = await w.holder(await w.office(`Chapter ${++n}`, { body: 'chapter', permissions: ['mailbox.manage', 'mailbox.view'] }))
      assert.equal(await w.refused(A.session, 'requireMailbox', x.id, 1), 'NOT_FOUND')
      assert.equal(await w.refused(C.session, 'requireMailbox', x.id, 1), 'NOT_FOUND')
      assert.equal(await w.refused(C.session, 'grantMailbox', x.id, { office: x.assistant, level: 1 }), 'NOT_FOUND')
      assert.equal(await w.ok(x.S.session, 'sharingOf', x.secretary).then((v) => v.mailboxes.length), 1)
      assert.equal(await w.ok(x.AS.session, 'sharingOf', x.assistant), null)
      await w.ok(A.session, 'removeMailbox', x.id)
      assert.equal(await w.count('mailbox_grants where mailbox_id = ?', [x.id]), 0)
    })
  })
}
