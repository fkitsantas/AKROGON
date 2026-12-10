// Issue 94, step P8 (see the issue opened for it): a person's own data and the erasure of a former member, on a real database, through the real services and guards in worker
// processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was
// taken): if a test fails, read the first failure before judging the code or the test. The permission cases for eraseMember and exportOwnData in both bodies are in tests/bodies-database.test.mjs.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const root = path.resolve(import.meta.dirname, '..')
// One command of the restore worker (tests/support/restore-worker.mjs), run to its end: the engine, from the source.
async function command(shared, body) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify(body)], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  const code = await new Promise((resolve) => child.once('exit', resolve))
  assert.equal(code, 0, `${out}${err}`)
  const result = out.match(/^RESULT (.*)$/m)
  return result && JSON.parse(result[1])
}

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('members erase tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const KEEPER = ['members.view', 'members.create', 'members.status', 'members.invite', 'members.delete', 'levels.set']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`members erase on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })
    const keeper = async (body = 'lodge', permissions = KEEPER, minutes = 1) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions }), { minutes })
    // A linked member with a degree, an invitation and a code on their address, a session that was asked who is online, and a name copied into a status row, a degree and a file.
    const linked = async (s, body = 'lodge') => {
      const id = (await w.ok(s.session, 'addMember', body, { firstName: 'Ann', lastName: `Smith${++n}`, knownAs: 'Annie', membershipNumber: `${n}` })).id
      const P = await w.person()
      await w.d.q('update people set user_id = ?, email = ?, phone = \'07700 900123\', address = \'1 High Street\' where id = ?', [P.userId, P.email, id])
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ? and body = ?`, [id, body])
      await w.d.q(`update sessions set contact_at = ${w.d.ago(5)} where user_id = ?`, [P.userId])
      await w.d.q('update users set appear_offline = ? where id = ?', [true, P.userId])
      await w.d.q(`insert into passkeys (id, user_id, credential_id, public_key, alg, sign_count, backup_eligible, name, created_at) values (?, ?, ?, 'AA', -7, 0, ${w.d.postgres ? 'false' : '0'}, 'Her phone', ${w.d.ago(0)})`, [randomUUID(), P.userId, randomUUID().replace(/-/g, '')])
      await w.d.q(`insert into invitations (id, token_hash, email, purpose, expires_at, created_by, created_at) values (?, ?, ?, 'link_membership', ${w.d.ago(-3600)}, ?, ${w.d.ago(0)})`, [randomUUID(), randomUUID().replaceAll('-', '').padEnd(64, '0'), P.email, s.userId])
      return { id, P }
    }
    const end = (s, id, to = 'resigned') => w.ok(s.session, 'changeStatus', 'lodge', id, to, {})
    const person = async (id) => (await w.d.q('select * from people where id = ?', [id]))[0]

    test('exportOwnData gives the person their own record, sign-in and presence, and nobody else\'s', async () => {
      const s = await keeper(), a = await linked(s), b = await linked(s)
      const mine = await w.ok(a.P.session, 'exportOwnData')
      assert.deepEqual([mine.person.firstName, mine.person.knownAs, mine.person.email], ['Ann', 'Annie', a.P.email])
      assert.deepEqual([mine.person.phone, mine.person.address], ['07700 900123', '1 High Street'], 'contact details are the person\'s own data')
      assert.equal(mine.signIn.email, a.P.email); assert.equal(mine.signIn.appearOffline, true)
      assert.ok(mine.signIn.sessions[0].lastAskedWhoIsOnlineAt, 'what who-is-online kept is included')
      assert.deepEqual(mine.signIn.passkeys.map((k) => k.name), ['Her phone']); assert.ok(!JSON.stringify(mine).includes('AA"'), 'a passkey is listed by name and time, never its key')
      assert.deepEqual(mine.memberships.map((m) => [m.body, m.status, m.linked]), [['lodge', 'active', true]])
      const text = JSON.stringify(mine)
      assert.ok(!text.includes(b.P.email) && !text.includes(b.id), 'only their own')
      assert.ok(!text.includes(s.email), 'no officer\'s address')
    })

    test('exportOwnData: nobody signed in, a person with no record and a sign-in older than 15 minutes are refused', async () => {
      const P = await w.person(), a = await linked(await keeper()), old = await w.session(a.P.userId, 30)
      assert.equal(await w.refused(null, 'exportOwnData'), 'FORBIDDEN')
      assert.equal(await w.refused(P.session, 'exportOwnData'), 'NOT_FOUND')
      assert.equal(await w.refused(old, 'exportOwnData'), 'SIGN_IN_AGAIN')
    })

    test('eraseMember needs members.delete in the body: the Secretary without it, the other body\'s officer and nobody are refused and nothing changes', async () => {
      const s = await keeper(), a = await linked(s); await end(s, a.id)
      const without = await keeper('lodge', ['members.view', 'members.status']), chapter = await keeper('chapter')
      const before_ = [await w.count('audit_entries'), (await person(a.id)).first_name]
      for (const who of [without, chapter, null]) assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, 'eraseMember', 'lodge', a.id)))
      assert.deepEqual([await w.count('audit_entries'), (await person(a.id)).first_name], before_)
    })

    test('eraseMember needs a sign-in from the last 15 minutes', async () => {
      const s = await keeper(), a = await linked(s); await end(s, a.id)
      const stale = await keeper('lodge', KEEPER, 30)
      assert.equal(await w.refused(stale.session, 'eraseMember', 'lodge', a.id), 'SIGN_IN_AGAIN')
      assert.equal((await person(a.id)).anonymised_at, null)
    })

    test('a member who has not ended, and a sign-in that holds an office, are not erased', async () => {
      const s = await keeper(), active = await linked(s)
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', active.id), 'STILL_MEMBER')
      await end(s, active.id)
      await w.assign(await w.office(`Seat ${++n}`), active.P.userId)
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', active.id), 'HOLDS_OFFICE')
      assert.equal((await person(active.id)).anonymised_at, null)
    })

    test('an open handover that names the person, by sign-in or by address, stops the erasure; once it is closed the erasure goes through', async () => {
      for (const byAddress of [false, true]) {
        const s = await keeper(), a = await linked(s); await end(s, a.id)
        const target = await w.office(`Seat ${++n}`)
        const transfer = await w.seed({ office: target, outgoing: await w.holder(target), incoming: a.P, createdBy: s.userId, status: byAddress ? 'invited' : 'accepted' }) // accepted names the sign-in, invited only the address
        assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', a.id), 'IN_HANDOVER', byAddress ? 'by address' : 'by sign-in')
        assert.equal((await person(a.id)).anonymised_at, null)
        await w.d.q("update office_transfers set status = 'cancelled', open_marker = null where id = ?", [transfer])
        assert.deepEqual(await w.ok(s.session, 'eraseMember', 'lodge', a.id), { erased: true })
      }
    })

    // #146 (security review). NOT RUN when written (no database was allowed).
    test('erasing a member cuts their reply links and removes the guest names they typed, and keeps their reply and where they sat', async () => {
      const s = await keeper(), a = await linked(s), b = await linked(await keeper('chapter'), 'chapter')
      const m = [randomUUID(), randomUUID()], hash = () => randomUUID().replaceAll('-', '').padEnd(64, '0')
      for (const [i, body] of ['lodge', 'chapter'].entries()) await w.d.q(`insert into meetings (id, body, kind, status, starts_at, ends_at, zone, created_by, created_at, updated_at) values (?, ?, 'regular', 'planned', ${w.d.ago(-80000)}, ${w.d.ago(-86400)}, 'Europe/London', ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [m[i], body, s.userId])
      await w.d.q(`insert into memberships (id, person_id, body, current_status, created_at, linked_at) values (?, ?, 'chapter', 'active', ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), a.id])
      for (const meeting of m) {
        await w.d.q(`insert into meeting_recipients (id, meeting_id, person_id, token_hash, expires_at, created_at) values (?, ?, ?, ?, ${w.d.ago(-3600)}, ${w.d.ago(0)})`, [randomUUID(), meeting, a.id, hash()])
        await w.d.q(`insert into meeting_replies (id, meeting_id, person_id, attending, guests, guest_note, via, created_at, updated_at) values (?, ?, ?, 'yes', 1, 'Bro. Guest', 'link', ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), meeting, a.id])
        await w.d.q(`insert into meeting_attendance (id, meeting_id, person_id, recorded_by, recorded_at) values (?, ?, ?, ?, ${w.d.ago(0)})`, [randomUUID(), meeting, a.id, s.userId])
      }
      const links = async (meeting) => Number((await w.d.q('select count(*) as n from meeting_recipients where meeting_id = ? and person_id = ?', [meeting, a.id]))[0].n)
      const notes = async (meeting) => (await w.d.q('select guest_note from meeting_replies where meeting_id = ? and person_id = ?', [meeting, a.id]))[0].guest_note
      await end(s, a.id)
      assert.deepEqual([await links(m[0]), await notes(m[0])], [0, 'Bro. Guest'], 'resigning cuts the lodge link at once; the guest name stays until erasure')
      assert.deepEqual([await links(m[1]), await notes(m[1])], [1, 'Bro. Guest'], 'the chapter\'s link is the chapter\'s')
      assert.deepEqual(await w.ok(s.session, 'eraseMember', 'lodge', a.id), { erased: true })
      assert.equal(await notes(m[0]), null, 'the lodge\'s guest name is gone')
      assert.deepEqual([await links(m[1]), await notes(m[1])], [1, 'Bro. Guest'], 'the chapter still has the person: its link and note stay')
      assert.equal(Number((await w.d.q('select count(*) as n from meeting_replies where person_id = ?', [a.id]))[0].n), 2, 'the replies stay')
      assert.equal(Number((await w.d.q('select count(*) as n from meeting_attendance where person_id = ?', [a.id]))[0].n), 2, 'attendance keeps the person; the name shown is Former member')
      assert.equal(b.id !== a.id, true)
    })

    test('no officer erases themselves', async () => {
      const s = await keeper(), other = await keeper(), id = (await w.ok(s.session, 'addMember', 'lodge', { firstName: 'Self', lastName: `Eraser${++n}` })).id
      await w.d.q('update people set user_id = ? where id = ?', [s.userId, id])
      await end(other, id)
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', id), 'FORBIDDEN')
    })

    test('erasing keeps the history as it is: the name, email, link, sessions, codes and presence are gone; memberships, statuses, degrees and the actors\' ids stay, with no name; one entry holds the id and nothing else', async () => {
      const s = await keeper(), a = await linked(s)
      await w.ok(s.session, 'setLevel', 'lodge', a.id, 2, {})
      await end(s, a.id)
      await w.d.q(`insert into audit_entries (id, actor_kind, actor_id, actor_name, action, record_type, record_id, result, created_at) values (?, 'person', ?, 'Ann Smith', 'member.added', 'membership', ?, 'success', ${w.d.ago(0)})`, [randomUUID(), a.P.userId, randomUUID()]) // she once acted
      await w.d.q('update membership_statuses set set_by_user_id = ?, set_by_name = ? where membership_id in (select id from memberships where person_id = ?)', [a.P.userId, 'Ann Smith', a.id])
      const before_ = { memberships: await w.count('memberships where person_id = ?', [a.id]), statuses: await w.count('membership_statuses'), levels: await w.count('person_levels where person_id = ?', [a.id]), audit: await w.count('audit_entries') }
      assert.deepEqual(await w.ok(s.session, 'eraseMember', 'lodge', a.id), { erased: true })
      const p = await person(a.id)
      assert.equal(p.first_name, 'Former member'); assert.match(p.last_name, /^#[0-9a-f]{8}$/)
      assert.deepEqual([p.known_as, p.email, p.user_id, p.phone, p.address], [null, null, null, null, null]); assert.ok(p.anonymised_at)
      assert.equal(await w.count('sessions where user_id = ?', [a.P.userId]), 0, 'and with them what who-is-online kept')
      assert.equal(await w.count('passkeys where user_id = ?', [a.P.userId]), 0, 'and the passkeys, which sign the person in')
      assert.equal(await w.count('invitations where email = ?', [a.P.email]), 0)
      const user = (await w.d.q('select email, appear_offline from users where id = ?', [a.P.userId]))[0]
      assert.ok(!user.email.includes(a.P.email.split('@')[0])); assert.ok(!user.appear_offline)
      assert.equal(await w.count('memberships where person_id = ? and linked_at is null', [a.id]), before_.memberships)
      assert.deepEqual([await w.count('memberships where person_id = ?', [a.id]), await w.count('membership_statuses'), await w.count('person_levels where person_id = ?', [a.id])], [before_.memberships, before_.statuses, before_.levels])
      assert.equal(await w.count("membership_statuses where set_by_name = 'Ann Smith'"), 0)
      assert.equal(await w.count("audit_entries where actor_name = 'Ann Smith'"), 1, 'the history is add-only: it keeps the name it has')
      assert.equal(await w.count('audit_entries where actor_id = ?', [a.P.userId]) >= 1, true, 'the id of who acted stays')
      assert.equal(await w.count('audit_entries'), before_.audit + 1)
      const entry = (await w.d.q("select * from audit_entries where action = 'member.erased' and record_id = ?", [a.id]))[0]
      assert.equal(entry.record_id, a.id)
      assert.ok(!JSON.stringify(entry).includes('Ann') && !JSON.stringify(entry).includes(a.P.email))
      const again = await w.session(a.P.userId)
      assert.equal(await w.refused(again, 'requireMemberOf', 'lodge'), 'FORBIDDEN', 'an erased account opens nothing')
      assert.equal(await w.refused(again, 'exportOwnData'), 'NOT_FOUND')
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', a.id), 'NOT_FOUND', 'once')
      const page = JSON.stringify(await w.ok(s.session, 'memberPage', 'lodge', a.id))
      assert.ok(!page.includes('Annie') && !page.includes('Smith'))
      assert.ok(!w.worker(0).log().includes(a.P.email))
    })

    test('the names copied onto files this person added become Former member, and the officer who added them is still known by id and office', async () => {
      const s = await keeper(), a = await linked(s); await end(s, a.id)
      const file = randomUUID()
      await w.d.q(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, 'lodge', 1, 't', 'f.pdf', 10, 'pdf', ?, ?, 'Ann Smith', 'Secretary', ${w.d.ago(0)})`, [file, 'a'.repeat(64), a.P.userId])
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      const row = (await w.d.q('select added_by_user_id, added_by_name, added_by_office from files where id = ?', [file]))[0]
      assert.deepEqual([row.added_by_user_id, row.added_by_name, row.added_by_office], [a.P.userId, 'Former member', 'Secretary'])
      await w.d.q('delete from files where id = ?', [file]) // it has no bytes on disk, and a backup would refuse it
    })

    // The lodge and the chapter are separate bodies (#134): each erases on its own, with its own right, and the person's record and sign-in go only with the last.
    test('a person of both bodies: the lodge erases its own data with the lodge\'s right alone, the person and sign-in stay for the chapter, and the chapter\'s erasure later takes them', async () => {
      const s = await keeper(), c = await keeper('chapter'), a = await linked(s)
      await w.ok(c.session, 'addMember', 'chapter', { personId: a.id })
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ? and body = 'chapter'`, [a.id])
      await w.d.q('update membership_statuses set set_by_user_id = ?, set_by_name = ? where membership_id in (select id from memberships where person_id = ?)', [a.P.userId, 'Ann Smith', a.id])
      await end(s, a.id)
      assert.equal(await w.refused(c.session, 'eraseMember', 'lodge', a.id), 'FORBIDDEN', 'the chapter\'s right is not the lodge\'s')
      const files = [randomUUID(), randomUUID()]
      for (const [i, body] of ['chapter', 'lodge'].entries()) await w.d.q(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, ?, 1, 't', 'f.pdf', 10, 'pdf', ?, ?, 'Ann Smith', 'Secretary', ${w.d.ago(0)})`, [files[i], body, 'a'.repeat(64), a.P.userId])
      const names = async () => (await w.d.q('select added_by_name as n from files where id in (?, ?) order by body', files)).map((r) => r.n) // chapter, then lodge
      const target = await w.office(`Chapter seat ${++n}`, { body: 'chapter' })
      const transfer = await w.seed({ office: target, outgoing: await w.holder(target), incoming: a.P, createdBy: c.userId, status: 'accepted' })
      assert.deepEqual(await w.ok(s.session, 'eraseMember', 'lodge', a.id), { erased: true }, 'a chapter handover does not stop the lodge\'s erasure, nor the active chapter membership')
      assert.deepEqual(await names(), ['Ann Smith', 'Former member'], 'the chapter file keeps the name while the chapter has the person; the lodge file is renamed')
      const p = await person(a.id)
      assert.deepEqual([p.first_name, p.email, p.user_id, p.anonymised_at], ['Ann', a.P.email, a.P.userId, null], 'the person stays for the other body')
      assert.equal(await w.count('sessions where user_id = ?', [a.P.userId]) > 0, true)
      assert.equal(await w.count("memberships where person_id = ? and body = 'lodge' and erased_at is not null and linked_at is null", [a.id]), 1)
      assert.equal(await w.count("memberships where person_id = ? and body = 'chapter' and erased_at is null and linked_at is not null", [a.id]), 1)
      const copies = (name, body) => w.count("membership_statuses where set_by_name = ? and membership_id in (select id from memberships where person_id = ? and body = ?)", [name, a.id, body])
      assert.deepEqual([await copies('Former member', 'lodge'), await copies('Ann Smith', 'lodge')], [1, 0], 'the copies in the lodge')
      assert.deepEqual([await copies('Former member', 'chapter'), await copies('Ann Smith', 'chapter')], [0, 1], 'the copies in the chapter stay')
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', a.id), 'NOT_FOUND', 'once')
      const shown = (await w.ok(s.session, 'listMembers', 'lodge', {})).rows.find((r) => r.id === a.id)
      assert.equal(shown.name.startsWith('Former member'), true, 'the lodge shows them as erased')
      assert.equal(await w.refused(c.session, 'eraseMember', 'chapter', a.id), 'STILL_MEMBER', 'the chapter\'s own membership must have ended')
      await w.ok(c.session, 'changeStatus', 'chapter', a.id, 'resigned', {})
      assert.equal(await w.refused(c.session, 'eraseMember', 'chapter', a.id), 'IN_HANDOVER', 'the last body is stopped by any open handover')
      await w.d.q("update office_transfers set status = 'cancelled', open_marker = null where id = ?", [transfer])
      assert.deepEqual(await w.ok(c.session, 'eraseMember', 'chapter', a.id), { erased: true })
      const q = await person(a.id)
      assert.deepEqual([q.first_name, q.email, q.user_id], ['Former member', null, null]); assert.ok(q.anonymised_at)
      assert.equal(await w.count('sessions where user_id = ?', [a.P.userId]), 0)
      assert.equal(await copies('Ann Smith', 'chapter'), 0)
      assert.deepEqual(await names(), ['Former member', 'Former member'], 'the last erasure renames the copies of every body')
      await w.d.q('delete from files where id in (?, ?)', files) // no bytes on disk: a backup would refuse them
      // The last erasure renames a copy wherever it was written: here a degree and a status in a lodge row the person was never asked about, and a file of the chapter.
      assert.equal(await w.count("person_levels where set_by_name = 'Ann Smith' and set_by_user_id = ?", [a.P.userId]), 0)
    })

    // #134: the pages other than the members list show the erased name too. NOT RUN when written (no database was allowed).
    test('a person of both bodies whom the lodge erased: the lodge\'s history and its search show Former member, the chapter\'s still show the name, and the stored entries are not rewritten', async () => {
      const s = await keeper('lodge', [...KEEPER, 'audit.view']), c = await keeper('chapter', ['audit.view', 'members.view', 'members.create', 'members.status']), a = await linked(s)
      await w.ok(c.session, 'addMember', 'chapter', { personId: a.id })
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ? and body = 'chapter'`, [a.id])
      await end(s, a.id)
      const entry = randomUUID(), other = randomUUID()
      for (const [id, body] of [[entry, 'lodge'], [other, 'chapter']]) await w.d.q(`insert into audit_entries (id, actor_kind, actor_id, actor_name, action, record_type, record_id, body, result, created_at) values (?, 'person', ?, 'W.Bro. Ann Smith', 'member.added', 'membership', ?, ?, 'success', ${w.d.ago(0)})`, [id, a.P.userId, id, body])
      assert.deepEqual(await w.ok(s.session, 'eraseMember', 'lodge', a.id), { erased: true })
      const actor = async (session, body, id, call = 'recentEntries') => { const r = await w.ok(session, call, body, ...(call === 'historyPage' ? [{}, 200] : [])); return (call === 'historyPage' ? r.entries : r).find((e) => e.id === id)?.actor }
      const former = `Former member #${a.id.slice(0, 8)}`
      for (const call of ['recentEntries', 'historyPage']) {
        assert.equal(await actor(s.session, 'lodge', entry, call), former, `${call}: the lodge no longer sees the name`)
        assert.equal(await actor(c.session, 'chapter', other, call), 'W.Bro. Ann Smith', `${call}: the chapter still does`)
      }
      assert.equal((await w.ok(s.session, 'historyPage', 'lodge', { person: 'Ann Smith' }, 200)).entries.some((e) => e.id === entry), false, 'a search by the erased name finds nothing in the lodge')
      assert.equal((await w.ok(c.session, 'historyPage', 'chapter', { person: 'Ann Smith' }, 200)).entries.some((e) => e.id === other), true, 'and still finds her in the chapter')
      assert.equal((await w.d.q('select actor_name as n from audit_entries where id = ?', [entry]))[0].n, 'W.Bro. Ann Smith', 'the stored entry is as written')
    })

    // Security review of #134: a body that erased the person treats them like an anonymised one, in every service that loads the membership.
    test('an erased membership is NOT_FOUND to every service that loads it, though the person stays for the other body', async () => {
      const s = await keeper(), c = await keeper('chapter'), a = await linked(s)
      await w.ok(c.session, 'addMember', 'chapter', { personId: a.id })
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ? and body = 'chapter'`, [a.id])
      const level = (await w.ok(s.session, 'setLevel', 'lodge', a.id, 2, {})).id
      await end(s, a.id)
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      assert.equal((await person(a.id)).anonymised_at, null, 'the person stays for the chapter')
      const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '')
      const membership = (await w.d.q("select id from memberships where person_id = ? and body = 'lodge'", [a.id]))[0].id
      await w.d.q(`insert into invitations (id, token_hash, email, purpose, subject_id, expires_at, created_by, created_at) values (?, ?, ?, 'link_membership', ?, ${w.d.ago(-3600)}, ?, ${w.d.ago(0)})`, [randomUUID(), createHash('sha256').update(token).digest('hex'), a.P.email, membership, s.userId])
      await w.d.q("update memberships set current_status = 'active' where id = ?", [membership]) // as if the status were good: only the erasure must stop each of these
      const NOT = ['NOT_FOUND', 'INVITATION']
      for (const [name, ...args] of [['changeStatus', 'lodge', a.id, 'active', {}], ['inviteToLink', 'lodge', a.id, a.P.email], ['unlink', 'lodge', a.id], ['setLevel', 'lodge', a.id, 3, {}], ['setTitle', 'lodge', a.id, 'W.Bro.'], ['voidLevel', 'lodge', level, 'mistake']]) {
        assert.ok(NOT.includes(await w.refused(s.session, name, ...args)), name)
      }
      assert.equal(await w.refused(s.session, 'addMember', 'lodge', { personId: a.id }), 'ALREADY_MEMBER', 'an erased member is not added again')
      assert.equal(await w.refused(a.P.session, 'acceptLink', token), 'INVITATION')
      assert.equal(await w.count("memberships where id = ? and linked_at is null and erased_at is not null", [membership]), 1)
      assert.equal(await w.refused(a.P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN', 'no access to the body that erased them')
      assert.ok(await w.ok(a.P.session, 'requireMemberOf', 'chapter'), 'the chapter still has them')
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where id = ?`, [membership]) // even if the link came back: the erasure alone closes the door
      assert.equal(await w.refused(a.P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN', 'erased_at, not only linked_at, closes access')
      assert.deepEqual((await w.ok(a.P.session, 'exportOwnData')).memberships.map((m) => m.body), ['chapter'], 'their own export holds only what is left')
    })

    test('two erasures at once: one wins, the other is told it is gone, one entry is written', async () => {
      const s = await keeper(), t = await keeper(), a = await linked(s); await end(s, a.id)
      const before_ = await w.count("audit_entries where action = 'member.erased'")
      const answers = await Promise.all([w.call(0, s.session, 'eraseMember', 'lodge', a.id), w.call(1, t.session, 'eraseMember', 'lodge', a.id)])
      assert.equal(answers.filter((x) => x.ok).length, 1, JSON.stringify(answers))
      assert.equal(await w.count("audit_entries where action = 'member.erased'"), before_ + 1)
    })
    // What recovery.ts does after a restore, with the restore engine itself: a backup, then the erasure, then the older data back, then the step.
    test('a restore of a backup made before the erasure brings the person back, and the step that follows it erases them again; the file holds the id and no name', async () => {
      const s = await keeper(), a = await linked(s); await end(s, a.id)
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      const lines = readFileSync(path.join(w.shared, 'revocations.jsonl'), 'utf8')
      assert.ok(lines.includes(a.id) && !lines.includes('Ann') && !lines.includes(a.P.email), 'ids and times only')
      await command(w.shared, { action: 'restore', file })
      assert.equal((await person(a.id)).first_name, 'Ann', 'the restore alone brings the person back')
      assert.equal(await command(w.shared, { action: 'reapply' }), 1)
      const p = await person(a.id)
      assert.deepEqual([p.first_name, p.known_as, p.email, p.user_id, p.phone, p.address], ['Former member', null, null, null, null, null]); assert.ok(p.anonymised_at)
      assert.equal(await w.count("audit_entries where action = 'member.erased' and record_id = ?", [a.id]), 1)
      assert.equal(await command(w.shared, { action: 'reapply' }), 0, 'repeating writes nothing more')
      assert.equal(await w.count("audit_entries where action = 'member.erased' and record_id = ?", [a.id]), 1)
    })

    test('after a restore, cutAccess alone closes the door of an erased person (sessions, codes, invitations, link) before any migration or re-erasure; the copies of their name wait for the erasure', async () => {
      const s = await keeper(), a = await linked(s); await end(s, a.id)
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      await command(w.shared, { action: 'restore', file })
      await command(w.shared, { action: 'cut' })
      const p = await person(a.id)
      assert.equal(p.user_id, a.P.userId, 'the link to the sign-in stays, so the erasure can still find it'); assert.equal(p.email, null)
      assert.equal(await w.count('users where id = ? and email = ?', [a.P.userId, `erased-${a.P.userId}@erased.invalid`]), 1); assert.equal(await w.count('sessions where user_id = ?', [a.P.userId]), 0); assert.equal(await w.count('passkeys where user_id = ?', [a.P.userId]), 0)
      assert.equal(await w.count('sign_in_challenges where email = ?', [a.P.email]), 0); assert.equal(await w.count('invitations where email = ?', [a.P.email]), 0)
      assert.deepEqual([p.first_name, p.last_name, p.known_as], ['Former member', `#${a.id.slice(0, 8)}`, null], 'the person\'s own name is replaced at once'); assert.equal(p.anonymised_at, null)
      assert.equal(await command(w.shared, { action: 'reapply' }), 1, 'and it still runs in full')
    })

    test('a restore re-applies an erasure in the body it was made in, and leaves the other body\'s data', async () => {
      const s = await keeper(), c = await keeper('chapter'), a = await linked(s)
      await w.ok(c.session, 'addMember', 'chapter', { personId: a.id }); await end(s, a.id)
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      await command(w.shared, { action: 'restore', file })
      assert.equal(await w.count("memberships where person_id = ? and body = 'lodge' and erased_at is not null", [a.id]), 0, 'the restore brings it back')
      await command(w.shared, { action: 'cut' })
      assert.equal((await person(a.id)).email, a.P.email, 'the chapter still has the person: their address stays')
      assert.equal(await command(w.shared, { action: 'reapply' }), 1)
      assert.equal(await w.count("memberships where person_id = ? and body = 'lodge' and erased_at is not null", [a.id]), 1)
      const p = await person(a.id)
      assert.deepEqual([p.first_name, p.user_id, p.anonymised_at], ['Ann', a.P.userId, null])
      assert.equal(await command(w.shared, { action: 'reapply' }), 0)
    })

    test('after a restore, a candidate who was not elected comes back with no name, and a removed candidate is gone again (cutAccess alone, then reapply); the registry holds ids only (#144)', async () => {
      const s = await keeper('lodge', [...KEEPER, 'candidates.manage'])
      const [x, y] = [(await w.ok(s.session, 'addMember', 'lodge', { firstName: 'Pro', lastName: `Poser${++n}` })).id, (await w.ok(s.session, 'addMember', 'lodge', { firstName: 'Sec', lastName: `Onder${++n}` })).id]
      const make = async () => (await w.ok(s.session, 'addCandidate', 'lodge', { firstName: 'Cand', lastName: `Idate${++n}`, email: `cand${n}@example.org`, proposerId: x, seconderId: y })).id
      const [rejected, removed, elected] = [await make(), await make(), await make()]
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      await w.ok(s.session, 'recordOutcome', 'lodge', rejected, 'not_elected'); await w.ok(s.session, 'removeCandidate', 'lodge', removed); await w.ok(s.session, 'recordOutcome', 'lodge', elected, 'elected')
      const text = readFileSync(path.join(w.shared, 'revocations.jsonl'), 'utf8')
      assert.ok(text.includes(rejected) && text.includes(removed) && !text.includes(elected) && !/Idate|example\.org/.test(text), 'ids only, and an elected candidate is not listed')
      await command(w.shared, { action: 'restore', file })
      assert.equal(await w.count('candidates where id = ? and last_name is not null', [rejected]), 1, 'the restore alone brings the name back')
      await command(w.shared, { action: 'cut' })
      const [row] = await w.d.q('select * from candidates where id = ?', [rejected])
      assert.deepEqual([row.first_name, row.last_name, row.email, row.proposer_id, row.seconder_id, row.meeting_id], [null, null, null, null, null, null])
      assert.equal(await w.count('candidates where id = ?', [removed]), 0)
      assert.equal(await w.count('candidates where id = ? and last_name is not null', [elected]), 1, 'an elected candidate is not touched')
      await command(w.shared, { action: 'reapply' })
      assert.equal(await w.count('candidates where id = ? and last_name is not null', [rejected]), 0, 'repeating changes nothing')
    })

    test('an erasure that did not happen leaves nothing that a restore applies: refused attempts write no line, and a withdrawn line is ignored', async () => {
      const s = await keeper(), a = await linked(s) // still a member: refused
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      assert.equal(await w.refused(s.session, 'eraseMember', 'lodge', a.id), 'STILL_MEMBER')
      assert.ok(!existsSync(path.join(w.shared, 'revocations.jsonl')) || !readFileSync(path.join(w.shared, 'revocations.jsonl'), 'utf8').includes(a.id))
      await command(w.shared, { action: 'restore', file })
      assert.equal(await command(w.shared, { action: 'reapply' }), 0)
      assert.equal((await person(a.id)).first_name, 'Ann')
    })

    test('the name copies of a person who was unlinked before the erasure become Former member too, found by the sign-in their link was made with', async () => {
      const s = await keeper(), a = await linked(s)
      await w.d.q(`insert into audit_entries (id, actor_kind, actor_id, actor_name, action, record_type, record_id, result, created_at) values (?, 'person', ?, 'Ann Smith', 'member.linked', 'person', ?, 'success', ${w.d.ago(0)})`, [randomUUID(), a.P.userId, a.id])
      await w.d.q('update membership_statuses set set_by_user_id = ?, set_by_name = ? where membership_id in (select id from memberships where person_id = ?)', [a.P.userId, 'Ann Smith', a.id])
      await end(s, a.id)
      await w.ok(s.session, 'unlink', 'lodge', a.id)
      assert.equal((await person(a.id)).user_id, null, 'unlinked first')
      await w.ok(s.session, 'eraseMember', 'lodge', a.id)
      assert.equal(await w.count("membership_statuses where set_by_name = 'Ann Smith' and membership_id in (select id from memberships where person_id = ?)", [a.id]), 0)
      assert.equal(await w.count("audit_entries where actor_name = 'Ann Smith' and record_id = ?", [a.id]), 1, 'the history is not rewritten')
    })
  })
}
