// Members' phone and address (#144) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs).
// NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('contacts tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`contacts on ${where}`, { concurrency: 1 }, () => {
    let w, sec, plain, chap, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      const officer = async (body, permissions) => w.holder(await w.office(`${body} Officer ${++n}`, { body, permissions }))
      sec = await officer('lodge', ['members.view', 'members.create', 'members.contact.view', 'settings.edit'])
      plain = await officer('lodge', ['members.view', 'members.create']) // no contact right
      chap = await officer('chapter', ['members.view', 'members.contact.view', 'settings.edit'])
    })
    after(async () => { await w?.close() })
    const member = async () => (await w.ok(sec.session, 'addMember', 'lodge', { firstName: 'Con', lastName: `Tact${++n}` })).id

    test('nothing is kept while the setting is off: setContacts is refused with OFF and getContacts shows nothing', async () => {
      const id = await member()
      assert.equal(await w.refused(sec.session, 'setContacts', 'lodge', id, { phone: '07700 900123' }), 'OFF')
      assert.deepEqual(await w.ok(sec.session, 'getContacts', 'lodge', id), { on: false, phone: null, address: null })
    })
    test('the switch needs settings.edit in the body; then the contact right sees and changes them, and others do not', async () => {
      assert.ok(REFUSED.includes(await w.refused(plain.session, 'setContactSetting', 'lodge', true)))
      assert.ok(REFUSED.includes(await w.refused(chap.session, 'setContactSetting', 'lodge', true)))
      await w.ok(sec.session, 'setContactSetting', 'lodge', true)
      const id = await member()
      await w.ok(sec.session, 'setContacts', 'lodge', id, { phone: '07700 900123', address: '1 High Street\nTown' })
      assert.deepEqual(await w.ok(sec.session, 'getContacts', 'lodge', id), { on: true, phone: '07700 900123', address: '1 High Street\nTown' })
      for (const [who, body, name, ...args] of [[plain, 'lodge', 'getContacts', id], [plain, 'lodge', 'setContacts', id, { phone: 'x' }], [chap, 'lodge', 'getContacts', id], [null, 'lodge', 'getContacts', id]]) assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, name, body, ...args)), name)
      assert.ok(REFUSED.includes(await w.refused(chap.session, 'setContacts', 'chapter', id, { phone: 'x' })), 'a lodge member is no member of the chapter')
      assert.equal(await w.count("people where id = ? and phone = '07700 900123'", [id]), 1, 'refused calls changed nothing')
    })
    test('the history names the boxes and never what is in them', async () => {
      const id = await member()
      await w.ok(sec.session, 'setContacts', 'lodge', id, { phone: '07700 111222', address: 'Secretstreet 9' })
      const text = JSON.stringify(await w.d.q("select * from audit_entries where record_id = ? and action = 'member.contacts.set'", [id]))
      assert.ok(text.includes('phone') && !text.includes('07700') && !text.includes('Secretstreet'))
    })
    test('import and export carry phone and address only when the setting is on and, for the export, the officer holds the contact right', async () => {
      const x = `${++n}`
      await w.ok(sec.session, 'importMembers', 'lodge', `First name,Last name,Phone,Address\nIm,Port${x},07700 555${x},"9 Mill Lane, Town"`, { map_firstName: '0', map_lastName: '1', map_phone: '2', map_address: '3' })
      assert.equal(await w.count("people where last_name = ? and phone is not null and address is not null", [`Port${x}`]), 1)
      assert.ok((await w.ok(sec.session, 'exportMembers', 'lodge')).csv.includes('Phone,Address') && (await w.ok(sec.session, 'exportMembers', 'lodge')).csv.includes('07700 555'))
      assert.ok(!(await w.ok(plain.session, 'exportMembers', 'lodge')).csv.includes('07700 555'), 'no contact right: no phone')
      assert.equal((await w.ok(sec.session, 'previewImport', 'lodge', 'First name,Last name,Phone\nA,B,1')).contacts, true)
    })
    test('with the setting off again nothing is shown or written, and an import ignores the columns', async () => {
      await w.ok(sec.session, 'setContactSetting', 'lodge', false)
      const x = `${++n}`
      await w.ok(sec.session, 'importMembers', 'lodge', `First name,Last name,Phone\nOff,Ice${x},07700 666${x}`, { map_firstName: '0', map_lastName: '1', map_phone: '2' })
      assert.equal(await w.count('people where last_name = ? and phone is null', [`Ice${x}`]), 1)
      assert.ok(!(await w.ok(sec.session, 'exportMembers', 'lodge')).csv.includes('07700'))
    })
  })
}
