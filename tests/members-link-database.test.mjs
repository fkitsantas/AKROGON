// Issue 113 (step P3 of 94): linking a signed-in user to a person, unlinking, and the one door that decides member access (requireMemberOf), on a real database,
// through the real services and guards in worker processes (tests/support/transfers-worker.mjs), with a real mail sink for the link.
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the
// first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('members link tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const LINKING = ['members.view', 'members.create', 'members.status', 'members.invite']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`members link on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })
    const keeper = async (body = 'lodge', permissions = LINKING, minutes = 1) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions }), { minutes })
    const member = async (s, body = 'lodge') => (await w.ok(s.session, 'addMember', body, { firstName: 'Ann', lastName: `Smith${++n}` })).id
    const invite = (s, body, id, email) => w.call(0, s.session, 'inviteToLink', body, id, email)
    const linked = async (id) => (await w.d.q('select user_id from people where id = ?', [id]))[0].user_id
    // An invited and linked person: the whole road, returning what a test needs.
    const road = async (s, body = 'lodge') => {
      const id = await member(s, body), P = await w.person()
      assert.equal((await invite(s, body, id, P.email)).ok, true)
      await w.run()
      return { id, P, token: w.linkFor(P.email, 'link') }
    }
    const link = async (s, body = 'lodge') => { const r = await road(s, body); assert.equal((await w.call(0, r.P.session, 'acceptLink', r.token)).ok, true); return r }

    test('the whole road: invite names the address, a job mails a single-use link, the person signs in, sees the name and presses Accept; one transaction links, spends the link and signs out other browsers; the token is nowhere', async () => {
      const s = await keeper(), id = await member(s), P = await w.person()
      const other = await w.session(P.userId)
      const sent = await invite(s, 'lodge', id, P.email.toUpperCase())
      assert.equal(sent.ok, true, JSON.stringify(sent))
      assert.equal(w.smtp.sentTo(P.email), 0, 'nothing is sent until the job runs')
      await w.run()
      assert.equal(w.smtp.sentTo(P.email), 1)
      const token = w.linkFor(P.email, 'link')
      assert.match(token, /^[0-9a-f]{64}$/)
      assert.equal((await w.d.q('select token_hash from invitations where subject_id = (select id from memberships where person_id = ? and body = \'lodge\')', [id]))[0].token_hash, sha256(token), 'only the hash is stored')
      assert.equal(await linked(id), null, 'sending gives nothing')
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN', 'an invitation is not a membership of anything')
      const mail = w.smtp.messages.find((m) => m.to.includes(P.email)).body
      assert.ok(!mail.includes('Smith'), 'the mail says nothing of the record')
      const view = await w.ok(P.session, 'linkFor', token)
      assert.equal(view.state, 'usable'); assert.match(view.name, /^Ann Smith/)
      assert.equal(await linked(id), null, 'opening the page changes nothing')
      assert.equal((await w.call(0, P.session, 'acceptLink', token)).ok, true)
      assert.equal(await linked(id), P.userId)
      const access = await w.ok(P.session, 'requireMemberOf', 'lodge')
      assert.equal(access.access.personId, id)
      assert.equal(await w.count('sessions where user_id = ?', [P.userId]), 1, 'the other browsers are signed out')
      assert.equal(await w.count('sessions where token_hash = ?', [sha256(other)]), 0)
      assert.equal(await w.refused(P.session, 'acceptLink', token), 'INVITATION', 'the link works once')
      assert.deepEqual((await w.actions('member.%')).filter((a) => a !== 'member.added').slice(-3), ['member.link.invited', 'member.link.created', 'member.linked'])
      for (const [table, column] of [['jobs', 'payload'], ['audit_entries', 'changes'], ['notices', 'kind']]) assert.equal(await w.count(`${table} where ${w.postgres ? `cast(${column} as text)` : column} like ?`, [`%${token}%`]), 0, `${table} has no token`)
      const trail = JSON.stringify(await w.d.q("select action, record_type, record_id, changes, result from audit_entries where action like 'member.link%' or action = 'member.linked'")) // not the actor's name: the one who accepts is named by the address they signed in with
      assert.ok(!trail.includes(P.email) && !trail.includes(P.email.toUpperCase()), 'the history names fields, never an address')
      assert.ok(!w.worker(0).log().includes(token))
    })

    test('a verified email that equals a person\'s email gets no membership: nothing is found by address', async () => {
      const s = await keeper(), id = await member(s), P = await w.person()
      await w.d.q('update people set email = ? where id = ?', [P.email, id])
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
      assert.equal(await w.refused(P.session, 'acceptLink', 'f'.repeat(64)), 'INVITATION')
      assert.equal(await linked(id), null)
      assert.equal(await w.ok(P.session, 'ownRecord'), null)
    })

    test('unlinked, suspended, resigned, anonymised, deleted and the other body\'s people are refused by the one door; an honorary member is let in; a closed body is no body', async () => {
      const s = await keeper(), { id, P } = await link(s)
      assert.equal((await w.ok(P.session, 'requireMemberOf', 'lodge')).access.status, 'active')
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'chapter'), 'FORBIDDEN', 'a member of the lodge is nothing in the chapter')
      for (const to of ['honorary', 'active']) { assert.equal((await w.call(0, s.session, 'changeStatus', 'lodge', id, to, {})).ok, true); assert.equal((await w.ok(P.session, 'requireMemberOf', 'lodge')).access.status, to === 'honorary' ? 'honorary' : 'active') }
      for (const to of ['suspended', 'resigned']) {
        assert.equal((await w.call(0, s.session, 'changeStatus', 'lodge', id, to, {})).ok, true)
        assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN', `${to}: refused on the very next request, with the session still valid`)
        const mine = await w.session(P.userId) // a resignation also ends their sessions, as nothing else keeps them in
        assert.equal((await w.ok(mine, 'ownRecord')).memberships[0].status, to, 'only their own record is still theirs')
        assert.equal((await w.call(0, s.session, 'changeStatus', 'lodge', id, 'active', {})).ok, true)
      }
      for (const column of ['anonymised_at', 'deleted_at']) {
        await w.d.q(`update people set ${column} = ${w.d.ago(0)} where id = ?`, [id])
        const again = await w.session(P.userId)
        assert.equal(await w.refused(again, 'requireMemberOf', 'lodge'), 'FORBIDDEN', column)
        assert.equal(await w.ok(again, 'ownRecord'), null, column)
        await w.d.q(`update people set ${column} = null where id = ?`, [id])
      }
      await w.d.q('update lodge_settings set closed_at = ' + w.d.ago(0) + ' where slot = 1')
      try { assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN') } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 1') }
      assert.equal(await w.refused(null, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
    })

    test('an office, a title and the Administrator office add nothing: an officer who is not linked is no member', async () => {
      const s = await keeper(), admin = await w.administrator()
      for (const who of [s, admin]) assert.equal(await w.refused(who.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
    })

    test('only the right address, within 15 minutes, by a person whose link it is: another user, a stale sign-in and an expired or replaced link are all the one answer', async () => {
      const s = await keeper(), { id, P, token } = await road(s)
      const stranger = await w.person(), stale = await w.session(P.userId, 60)
      assert.equal(await w.refused(stranger.session, 'acceptLink', token), 'INVITATION')
      assert.equal(await w.ok(stranger.session, 'linkFor', token).then((v) => v.state), 'unusable')
      assert.equal(await w.refused(stale, 'acceptLink', token), 'SIGN_IN_AGAIN')
      assert.equal(await linked(id), null)
      // A second request replaces the link: the old one is dead from that moment, and only one new one works.
      await w.d.q('update audit_entries set created_at = ' + w.d.ago(120) + " where action = 'member.link.invited' and record_id = ?", [id]) // past the minute between two
      assert.equal((await invite(s, 'lodge', id, P.email)).ok, true)
      assert.equal(await w.refused(P.session, 'acceptLink', token), 'INVITATION')
      await w.run()
      const fresh = w.linkFor(P.email, 'link')
      assert.notEqual(fresh, token)
      await w.d.q('update invitations set expires_at = ' + w.d.ago(5) + ' where token_hash = ?', [sha256(fresh)])
      assert.equal(await w.refused(P.session, 'acceptLink', fresh), 'INVITATION', 'expired')
      assert.equal(await linked(id), null)
    })

    test('two users cannot take one record and one user cannot take two: of two accepting at once, one wins', async () => {
      const s = await keeper(), { id, P, token } = await road(s)
      const again = await w.session(P.userId)
      const answers = await Promise.all([w.call(0, P.session, 'acceptLink', token), w.call(1, again, 'acceptLink', token)])
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers))
      assert.equal(await linked(id), P.userId)
      // The same user and a second record: refused, the first link stays.
      const second = await member(s)
      assert.equal((await invite(s, 'lodge', second, P.email)).ok, true)
      await w.run()
      assert.equal(await w.refused(await w.session(P.userId), 'acceptLink', w.linkFor(P.email, 'link')), 'ALREADY_LINKED')
      assert.equal(await linked(second), null)
    })

    test('no officer links or unlinks themselves: another officer must', async () => {
      const s = await keeper(), other = await keeper(), id = await member(s)
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, s.email), 'FORBIDDEN', 'their own address')
      // A link made by the officer for their own address is refused at the door even if it was made some other way.
      await w.d.q('update people set email = ? where id = ?', [s.email, id])
      await w.d.q(`insert into invitations (id, token_hash, email, purpose, subject_id, expires_at, used_at, created_by, created_at) values (?, ?, ?, 'link_membership', ?, ${w.d.ago(-3600)}, null, ?, ${w.d.ago(0)})`, [randomUUID(), sha256('a'.repeat(64)), s.email, id, s.userId])
      assert.equal(await w.refused(s.session, 'acceptLink', 'a'.repeat(64)), 'INVITATION')
      assert.equal(await linked(id), null)
      // A record already linked to the officer: neither an invitation nor an unlink.
      await w.d.q('update people set user_id = ? where id = ?', [s.userId, id])
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ?`, [id])
      assert.equal(await w.refused(s.session, 'unlink', 'lodge', id), 'FORBIDDEN')
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, w.email()), 'FORBIDDEN')
      assert.equal(await linked(id), s.userId, 'nothing changed')
      assert.equal((await w.call(0, other.session, 'unlink', 'lodge', id)).ok, true)
      assert.equal(await linked(id), null)
    })

    test('inviteToLink needs members.invite in that body: the Membership Officer without it, the Administrator office alone, the other body\'s officer and a stranger are refused, and nothing is written', async () => {
      const s = await keeper(), id = await member(s)
      const viewer = await keeper('lodge', ['members.view', 'members.create', 'members.status']), admin = await w.administrator(), other = await keeper('chapter')
      const before_ = [await w.count('jobs'), await w.count('invitations'), await w.count('audit_entries')]
      for (const who of [viewer.session, admin.session, other.session, null]) assert.ok(REFUSED.includes(await w.refused(who, 'inviteToLink', 'lodge', id, w.email())))
      assert.ok(REFUSED.includes(await w.refused(s.session, 'inviteToLink', 'chapter', id, w.email())))
      assert.deepEqual([await w.count('jobs'), await w.count('invitations'), await w.count('audit_entries')], before_)
    })

    test('inviteToLink refuses a bad address, a stale sign-in, a person who is not in good standing, one already linked and an id that is no member', async () => {
      const s = await keeper(), stale = await keeper('lodge', LINKING, 60), id = await member(s)
      for (const bad of ['', 'no-at', 7, null]) assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, bad), 'BAD_INPUT')
      assert.equal(await w.refused(stale.session, 'inviteToLink', 'lodge', id, w.email()), 'SIGN_IN_AGAIN')
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', randomUUID(), w.email()), 'NOT_FOUND')
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', 'not-an-id', w.email()), 'NOT_FOUND')
      assert.equal((await w.call(0, s.session, 'changeStatus', 'lodge', id, 'resigned', {})).ok, true)
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, w.email()), 'NOT_FOUND')
      const done = (await link(s)).id
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', done, w.email()), 'ALREADY_LINKED')
    })

    test('a link is dead when the officer who made it no longer holds members.invite, and when the person is no longer in good standing', async () => {
      const s = await keeper(), r = await road(s)
      await w.d.q('delete from office_assignments where user_id = ?', [s.userId])
      assert.equal(await w.refused(r.P.session, 'acceptLink', r.token), 'INVITATION')
      const t = await keeper(), q = await road(t)
      await w.d.q("update memberships set current_status = 'resigned' where person_id = ?", [q.id])
      assert.equal(await w.refused(q.P.session, 'acceptLink', q.token), 'INVITATION')
      assert.equal(await linked(q.id), null)
    })

    test('unlink needs members.invite and a code from the last 15 minutes, takes effect on the very next request with the session still valid, and is in the history without a value', async () => {
      const s = await keeper(), viewer = await keeper('lodge', ['members.view']), admin = await w.administrator(), stale = await keeper('lodge', LINKING, 60)
      const { id, P } = await link(s)
      for (const who of [viewer.session, admin.session, null]) assert.ok(REFUSED.includes(await w.refused(who, 'unlink', 'lodge', id)))
      assert.equal(await w.refused(stale.session, 'unlink', 'lodge', id), 'SIGN_IN_AGAIN')
      assert.equal(await linked(id), P.userId)
      assert.equal((await w.ok(P.session, 'requireMemberOf', 'lodge')).access.personId, id)
      assert.equal((await w.call(0, s.session, 'unlink', 'lodge', id)).ok, true)
      assert.equal(await linked(id), null)
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
      assert.equal(await w.refused(s.session, 'unlink', 'lodge', id), 'NOT_LINKED')
      assert.equal(await w.count("audit_entries where action = 'member.unlinked' and record_id = ?", [id]) >= 1, true)
      assert.ok(!JSON.stringify(await w.d.q("select * from audit_entries where action = 'member.unlinked'")).includes(P.email))
    })

    test('a link is per body: the lodge officer links the lodge only, the chapter\'s own officer links the chapter, and each can unlink only their own; the person\'s sign-in stays until the last is cut', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter'), { id, P } = await link(l)
      assert.equal((await w.ok(P.session, 'requireMemberOf', 'lodge')).access.body, 'lodge')
      await w.ok(c.session, 'addMember', 'chapter', { personId: id })
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'chapter'), 'FORBIDDEN', 'added by the chapter, not yet linked by it')
      assert.equal(await w.refused(l.session, 'inviteToLink', 'chapter', id, P.email), 'FORBIDDEN', 'the lodge\'s officer holds nothing in the chapter')
      assert.equal(await w.refused(c.session, 'inviteToLink', 'chapter', id, w.email()), 'BAD_INPUT', 'the address is the one the person already signs in with')
      assert.equal((await invite(c, 'chapter', id, P.email)).ok, true)
      await w.run()
      const token = w.linkFor(P.email, 'link')
      assert.equal((await w.d.q('select count(*) as n from invitations where subject_id = (select id from memberships where person_id = ? and body = ?)', [id, 'chapter']))[0].n > 0, true, 'the invitation belongs to the chapter\'s membership')
      assert.equal((await w.call(0, P.session, 'acceptLink', token)).ok, true)
      assert.equal(await linked(id), P.userId)
      assert.equal((await w.ok(P.session, 'requireMemberOf', 'chapter')).access.body, 'chapter')
      assert.equal(await w.refused(l.session, 'unlink', 'chapter', id), 'FORBIDDEN')
      assert.equal((await w.call(0, l.session, 'unlink', 'lodge', id)).ok, true)
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
      assert.equal((await w.ok(P.session, 'requireMemberOf', 'chapter')).access.body, 'chapter', 'the chapter\'s link stays')
      assert.equal(await linked(id), P.userId, 'the sign-in stays on the person while a body still has its link')
      assert.equal((await w.call(0, c.session, 'unlink', 'chapter', id)).ok, true)
      assert.equal(await linked(id), null, 'and goes with the last one')
    })

    test('a lodge link opens only the lodge, even for a person who is also a chapter member, and a lodge-only officer may send it', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter'), P = await w.person(), id = await member(l)
      await w.ok(c.session, 'addMember', 'chapter', { personId: id })
      assert.equal((await invite(l, 'lodge', id, P.email)).ok, true)
      await w.run()
      assert.equal((await w.call(0, P.session, 'acceptLink', w.linkFor(P.email, 'link'))).ok, true)
      assert.equal(await w.count('memberships where person_id = ? and linked_at is not null', [id]), 1)
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'chapter'), 'FORBIDDEN')
    })

    test('a chapter link is dead when its officer no longer holds members.invite in the chapter, whatever they hold in the lodge', async () => {
      const both = await w.holder(await w.office(`Both lodge ${++n}`, { permissions: LINKING })), P = await w.person()
      const seat = await w.office(`Both chapter ${++n}`, { body: 'chapter', permissions: LINKING })
      const second = await w.assign(seat, both.userId)
      const id = await member(both, 'chapter')
      assert.equal((await invite(both, 'chapter', id, P.email)).ok, true)
      await w.run()
      const token = w.linkFor(P.email, 'link')
      await w.d.q('delete from office_assignments where id = ?', [second])
      assert.equal(await w.refused(P.session, 'acceptLink', token), 'INVITATION')
      assert.equal(await linked(id), null)
      await w.assign(seat, both.userId)
      assert.equal((await w.call(0, P.session, 'acceptLink', token)).ok, true)
    })

    test('the people of the other body are offered by name, style and email to a holder of members.create, nothing is audited for the read, and choosing one adds an unlinked membership of this body to the same person', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter'), viewer = await keeper('lodge', ['members.view'])
      const id = await member(c, 'chapter'), P = await w.person(), already = await member(c, 'chapter')
      await w.ok(l.session, 'addMember', 'lodge', { personId: already })
      await w.d.q('update people set email = ? where id = ?', [P.email, id])
      const before_ = await w.count('audit_entries')
      const list = await w.ok(l.session, 'suggestMembers', 'lodge')
      assert.equal(await w.count('audit_entries'), before_, 'a read is not audited')
      const one = list.find((x) => x.personId === id)
      assert.deepEqual(Object.keys(one).sort(), ['email', 'name', 'personId', 'style'])
      assert.deepEqual([one.style, one.email], ['Comp.', P.email])
      assert.ok(!list.some((x) => x.personId === already), 'already a member here')
      for (const who of [viewer.session, c.session, null]) assert.ok(REFUSED.includes(await w.refused(who, 'suggestMembers', 'lodge')))
      assert.deepEqual((await w.ok(c.session, 'suggestMembers', 'chapter')).some((x) => x.personId === id), false, 'and not the chapter\'s own people')
      await w.ok(l.session, 'addMember', 'lodge', { personId: id })
      assert.equal(await w.count('memberships where person_id = ?', [id]), 2, 'the same person, a second membership')
      assert.equal(await w.count('memberships where person_id = ? and linked_at is not null', [id]), 0, 'linked in neither until each body links it')
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
    })

    test('invitations to one person are limited as sign-in codes are: one a minute and five an hour, kept in the database, nothing is written by a refused one', async () => {
      const s = await keeper(), id = await member(s), address = w.email()
      assert.equal((await invite(s, 'lodge', id, address)).ok, true)
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, address), 'TOO_SOON')
      assert.equal(await w.count(`jobs where ${w.postgres ? 'cast(payload as text)' : 'payload'} like ?`, [`%${id}%`]), 1, 'the refused one queued nothing')
      for (let i = 0; i < 4; i++) await w.d.q(`insert into audit_entries (id, action, record_type, record_id, body, actor_kind, actor_id, actor_name, result, created_at) values (?, 'member.link.invited', 'person', ?, 'lodge', 'person', ?, 'x', 'success', ${w.d.ago(120 + i)})`, [randomUUID(), id, s.userId])
      await w.d.q('update audit_entries set created_at = ' + w.d.ago(100) + " where action = 'member.link.invited' and record_id = ? and actor_name <> 'x'", [id]) // the first is past the minute, so that it is the hour that counts
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', id, address), 'LIMIT')
      await w.d.q("update audit_entries set created_at = " + w.d.ago(7200) + " where action = 'member.link.invited' and record_id = ? and actor_name = 'x'", [id])
      await w.d.q('update audit_entries set created_at = ' + w.d.ago(120) + " where action = 'member.link.invited' and record_id = ? and actor_name <> 'x'", [id])
      assert.equal((await invite(s, 'lodge', id, address)).ok, true, 'the hour has passed for the old ones')
      assert.equal(await w.refused(s.session, 'inviteToLink', 'lodge', randomUUID(), address), 'NOT_FOUND', 'the limit is for one person, not for the officer')
    })

    test('a person whose only body is closed cannot be linked: nothing to check is not a pass', async () => {
      const s = await keeper(), r = await road(s)
      await w.d.q('update lodge_settings set closed_at = ' + w.d.ago(0) + ' where slot = 1')
      try { assert.equal(await w.refused(r.P.session, 'acceptLink', r.token), 'INVITATION') } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 1') }
      assert.equal(await linked(r.id), null)
      assert.equal((await w.call(0, r.P.session, 'acceptLink', r.token)).ok, true, 'open again: the same link works')
    })

    test('a suspended member sees their own record and nothing else', async () => {
      const s = await keeper(), { id, P } = await link(s)
      assert.equal((await w.call(0, s.session, 'changeStatus', 'lodge', id, 'suspended', {})).ok, true)
      assert.equal(await w.refused(P.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN')
      const own = await w.ok(P.session, 'ownRecord')
      assert.deepEqual(own.memberships.map((m) => [m.body, m.status]), [['lodge', 'suspended']])
      assert.equal(await w.ok(null, 'ownRecord').catch(() => 'refused'), 'refused')
    })
  })
}
