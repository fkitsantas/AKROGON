// Import and export of members (#144) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// before judging the code or the test. The pure parts are tests/members-csv.test.mjs and tests/members-import-rows.test.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('members import tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const MAP = { map_firstName: '0', map_lastName: '1', map_email: '2', map_number: '3' }

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`members import on ${where}`, { concurrency: 1 }, () => {
    let w, lodge, chapter, viewer, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      const officer = async (body, permissions) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions }))
      lodge = await officer('lodge', ['members.view', 'members.create'])
      chapter = await officer('chapter', ['members.view', 'members.create'])
      viewer = await officer('lodge', ['members.view']) // may look and take the list, may not import
    })
    after(async () => { await w?.close() })
    const tag = () => `t${++n}${randomUUID().slice(0, 6)}`
    const file = (rows) => ['First name,Last name,Email,Number', ...rows].join('\n')

    test('the import adds every person with a membership and an active status, and writes ONE entry with a count and no name or address', async () => {
      const [a, b] = [tag(), tag()], entries = await w.count("audit_entries where action = 'member.imported'")
      const csv = file([`Ann,Imp${a},${a}@example.org,7`, `"Bob, Jr",Imp${b},${b}@example.org,`])
      const preview = await w.ok(lodge.session, 'previewImport', 'lodge', csv)
      assert.deepEqual([preview.good, preview.errors.length], [2, 0])
      assert.equal(await w.count('people where last_name = ?', [`Imp${a}`]), 0, 'a preview writes nothing')
      assert.deepEqual(await w.ok(lodge.session, 'importMembers', 'lodge', csv, MAP), { imported: 2 })
      assert.equal(await w.count("audit_entries where action = 'member.imported'"), entries + 1)
      const rows = (await w.ok(lodge.session, 'listMembers', 'lodge', { query: `Imp${a}` })).rows
      assert.deepEqual(rows.map((r) => [r.status, r.number]), [['active', '7']])
      const [entry] = await w.d.q("select * from audit_entries where action = 'member.imported' order by created_at desc")
      assert.equal(entry.body, 'lodge')
      const { actor_name: _actor, ...shown } = entry // the officer's own address is the actor's name
      for (const secret of [a, b, 'Bob', 'example.org']) assert.ok(!JSON.stringify(shown).includes(secret), `${secret} must not be in the history`)
      assert.equal(await w.count('person_levels where person_id in (select id from people where last_name = ?)', [`Imp${a}`]), 0, 'a file sets no degree')
    })

    test('a row with an address already on file, in either body or twice in the file, refuses the whole file: nothing is written', async () => {
      const x = tag(), before_ = [await w.count('people'), await w.count('memberships'), await w.count('audit_entries')]
      await w.ok(lodge.session, 'importMembers', 'lodge', file([`Cy,Dup${x},${x}@example.org,`]), MAP)
      const again = file([`New,Fresh${x},fresh${x}@example.org,`, `Cy,Dup2${x},${x.toUpperCase()}@EXAMPLE.ORG,`])
      const preview = await w.ok(chapter.session, 'previewImport', 'chapter', again)
      assert.deepEqual([preview.good, preview.errors.map((e) => e.row)], [1, [3]], 'the address of a lodge member is refused in the chapter too')
      assert.equal(await w.refused(chapter.session, 'importMembers', 'chapter', again, MAP), 'HAS_ERRORS')
      const twice = file([`A,Tw${x},tw${x}@example.org,`, `B,Tw2${x},TW${x}@example.org,`])
      assert.equal(await w.refused(lodge.session, 'importMembers', 'lodge', twice, MAP), 'HAS_ERRORS')
      assert.equal(await w.count('people where last_name like ?', [`%${x}`]), 1, 'only the first import of Dup')
      assert.deepEqual([await w.count('memberships'), await w.count('audit_entries')], [before_[1] + 1, before_[2] + 1])
    })

    test('two imports with the same address at once: one wins, the other is refused', async () => {
      const x = tag(), csv = file([`P,Race${x},race${x}@example.org,`])
      const answers = await Promise.all([w.call(0, lodge.session, 'importMembers', 'lodge', csv, MAP), w.call(1, lodge.session, 'importMembers', 'lodge', csv, MAP)])
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers))
      assert.equal(await w.count('people where last_name = ?', [`Race${x}`]), 1)
    })

    test('too big, unreadable, empty and unmapped files are refused with their own codes', async () => {
      assert.equal(await w.refused(lodge.session, 'previewImport', 'lodge', 'a,"b\n1,2'), 'BAD_FILE')
      assert.equal(await w.refused(lodge.session, 'previewImport', 'lodge', 'x'.repeat(256 * 1024 + 1)), 'TOO_BIG')
      assert.equal(await w.refused(lodge.session, 'previewImport', 'lodge', '   '), 'BAD_INPUT')
      assert.equal(await w.refused(lodge.session, 'importMembers', 'lodge', file(['A,B,,']), { map_firstName: '0' }), 'BAD_INPUT')
      assert.equal(await w.refused(lodge.session, 'importMembers', 'lodge', 'First name,Last name,Email,Number', MAP), 'NOTHING')
    })

    test('import needs members.create in that body; the export needs members.view in that body; nobody signed in and the other body are refused', async () => {
      const csv = file([`A,B${tag()},,`]), before_ = await w.count('people')
      for (const [who, body] of [[viewer, 'lodge'], [chapter, 'lodge'], [lodge, 'chapter'], [null, 'lodge']]) {
        assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, 'importMembers', body, csv, MAP)))
        assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, 'previewImport', body, csv)))
      }
      for (const [who, body] of [[lodge, 'chapter'], [chapter, 'lodge'], [null, 'lodge']]) assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, 'exportMembers', body)))
      assert.equal(await w.count('people'), before_)
      assert.equal(typeof (await w.ok(viewer.session, 'exportMembers', 'lodge')).csv, 'string')
    })

    test('the export holds the body\'s members only, no erased member, no address, every formula made text, and writes one entry with the count', async () => {
      const x = tag(), entries = await w.count("audit_entries where action = 'member.exported'")
      await w.ok(lodge.session, 'importMembers', 'lodge', file([`=cmd,Exp${x},ex${x}@example.org,@1`, `Gone,Erased${x},,`]), MAP)
      await w.d.q("update memberships set erased_at = " + w.d.ago(0) + " where person_id in (select id from people where last_name = ?)", [`Erased${x}`])
      const { csv, count } = await w.ok(viewer.session, 'exportMembers', 'lodge')
      assert.ok(csv.includes("'=cmd") && !csv.includes(',=cmd') && !csv.startsWith('=cmd'), 'a formula is text')
      assert.ok(!csv.includes(`Erased${x}`) && !csv.includes('example.org'), 'no erased member, no address')
      assert.ok(csv.includes(`Exp${x}`) && count >= 1)
      assert.ok(!(await w.ok(chapter.session, 'exportMembers', 'chapter')).csv.includes(`Exp${x}`), 'the other body\'s list is its own')
      assert.equal(await w.count("audit_entries where action = 'member.exported'"), entries + 2)
    })
  })
}
