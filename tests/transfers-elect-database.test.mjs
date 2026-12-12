// The elect route of the handover engine (issue 116, step B2 of #90) on a real database: handovers with status arranged and route installation, in a group that has a plan,
// completed by the schedule or by "Complete all now" with no invitation, no approval, no acceptance and no starter. Needs TEST_DATABASES (see tests/database.test.mjs). Belongs
// in the CI job that gives each server a runner of its own (it holds locks). What it holds to: the plan's record is the whole authority (the seat rule and the starter are not
// asked), a person known by address only gets an account inside the completion, all of an Installation or none, a holder ended before the date is a vacant seat, somebody else in
// the seat refuses, completing twice completes once, a plan with no handover is finished by the tick at its date, and the old route is not reached from here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('elect route tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`the elect route of handovers on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    const holders = async (office) => (await w.d.q('select user_id from office_assignments where office_id = ? and active_marker = 1', [office])).map((r) => r.user_id)
    const userOf = async (email) => (await w.d.q('select id from users where email = ?', [email]))[0]?.id ?? null
    const plan = async (group, { state = 'confirmed', effective = null } = {}) => {
      const id = randomUUID()
      if (['elect', 'confirmed'].includes(state)) await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where open_marker = 1") // a body has one open plan: the one before is put away
      await w.d.q(`insert into installation_plans (id, body, state, open_marker, group_id, effective_at, set_by, confirmed_by, created_at, updated_at) values (?, 'lodge', ?, ?, ?, ${effective ?? 'null'}, ?, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [id, state, ['elect', 'confirmed'].includes(state) ? 1 : null, group, A.userId, A.userId])
      return id
    }
    const arranged = async (group, office, email, { outgoing = null, seat = 1, createdBy, held = false } = {}) => {
      const id = randomUUID()
      await w.d.q(
        `insert into office_transfers (id, office_id, group_id, outgoing_assignment_id, incoming_email, capacity, seat, status, open_marker, route, policy, invitation_seq, held_at, created_by, created_at, updated_at)
         values (?, ?, ?, ?, ?, 'holder', ?, 'arranged', 1, 'installation', ?, 0, ${held ? w.d.ago(5) : 'null'}, ?, ${w.d.ago(120)}, ${w.d.ago(120)})`,
        [id, office, group, outgoing?.assignment ?? null, email, seat, JSON.stringify({ timing: 'before_completion', approvals: [], inviteDays: 14 }), createdBy],
      )
      return id
    }
    // An Installation of one seat: a holder, an incoming address, a group whose date has come (or `later`), and its confirmed plan. The starter holds nothing.
    const installation = async ({ email = w.email('elect'), permissions = ['settings.edit', 'audit.view'], later = false } = {}) => {
      const office = await w.office(`Elect Office ${++n}`, { permissions }), P = await w.holder(office), starter = await w.person()
      const group = await w.group('Installation', A.userId, { effective: later ? w.d.ago(-3600) : w.d.ago(5) })
      const planId = await plan(group)
      const transfer = await arranged(group, office, email, { outgoing: P, createdBy: starter.userId })
      return { office, P, group, planId, transfer, email, starter }
    }
    const planState = async (id) => (await w.d.q('select state, open_marker, done_at from installation_plans where id = ?', [id]))[0]

    test('an Installation that leaves a granted person\'s seat vacant ends their leave to use the mailbox in their own mail client, and the Administrator gets the password task (#192)', async () => {
      const x = await installation()
      const office = await w.office(`Vacated Secretary ${++n}`, { permissions: ['tasks.manage'] }), G = await w.holder(office)
      const { id } = await w.ok(A.session, 'connectMailbox', office, { address: `vacated${n}@lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'secretary', password: 'Correct-Horse-9 battery' })
      await w.ok(A.session, 'grantClientAccess', id, { user: G.userId })
      await w.d.q(`insert into installation_items (id, plan_id, office_id, seat, outcome, revision, record_only, updated_by, updated_at) values (?, ?, ?, 1, 'vacant', 0, ${w.d.postgres ? 'false' : '0'}, ?, ${w.d.ago(60)})`, [randomUUID(), x.planId, office, A.userId])
      const tasks = () => w.count("office_tasks where title like 'Change the mailbox password%' and notes like ? and status = 'open'", [`%vacated${n}@%`])
      assert.equal(await tasks(), 0)
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.equal(await w.status(x.transfer), 'completed')
      assert.deepEqual(await holders(office), [], 'the seat is vacant')
      assert.equal(await w.count('mailbox_client_grants where mailbox_id = ? and active_marker = 1', [id]), 0, 'the leave ended')
      assert.equal((await w.d.q('select ended_reason from mailbox_client_grants where mailbox_id = ?', [id]))[0].ended_reason, 'left_office')
      assert.equal(await tasks(), 1, 'the Administrator is asked to change the password')
      assert.equal(await w.count("audit_entries where action = 'mailbox.client.ended' and record_id = ?", [id]), 1)
      assert.equal(await w.refused(G.session, 'revealClientSettings', id), 'NOT_FOUND')
    })

    test('by the date, with no invitation, approval, acceptance or manager: the schedule completes it, the new person has an account and the seat, the plan is done', async () => {
      const x = await installation()
      assert.equal(await userOf(x.email), null, 'no account before')
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.equal(await w.status(x.transfer), 'completed')
      const user = await userOf(x.email)
      assert.ok(user, 'an account was made at completion')
      assert.deepEqual(await holders(x.office), [user])
      assert.equal(await w.count('office_assignments where user_id = ? and active_marker is null', [x.P.userId]), 1, 'the old holder ended')
      const state = await planState(x.planId)
      assert.deepEqual([state.state, state.open_marker], ['done', null])
      assert.ok(state.done_at)
      assert.equal(await w.count("audit_entries where actor_kind = 'schedule' and action = 'installation.done' and record_id = ?", [x.planId]), 1)
      assert.equal(await w.count("audit_entries where action = 'transfer.completed' and subject_office_id = ?", [x.office]), 1)
      assert.equal(await w.count("notices where kind = 'transfer.completed.self' and user_id = ?", [user]), 1)
      assert.equal(await w.count('invitations where subject_id = ?', [x.transfer]), 0, 'no invitation was ever made')
    })

    test('a person who has an account keeps it', async () => {
      const known = await w.user(w.email('known'))
      const email = (await w.d.q('select email from users where id = ?', [known]))[0].email
      const x = await installation({ email })
      await w.enqueueDue(); await w.run()
      assert.deepEqual(await holders(x.office), [known])
      assert.equal(await w.count('users where email = ?', [email]), 1)
    })

    test('before the date nothing moves and nothing is queued', async () => {
      const x = await installation({ later: true })
      await w.enqueueDue(); await w.run()
      assert.equal(await w.status(x.transfer), 'arranged')
      assert.deepEqual(await holders(x.office), [x.P.userId])
      assert.equal(await userOf(x.email), null)
    })

    test('all of an Installation or none: a failure at the second seat leaves the first, its new account and the plan as they were', async () => {
      const a = await installation(), b = await installation()
      // one group of two seats: move b into a's group
      await w.d.q('update office_transfers set group_id = ? where id = ?', [a.group, b.transfer])
      await w.d.q("update transfer_groups set status = 'cancelled' where id = ?", [b.group])
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where id = ?", [b.planId])
      await w.d.q("update installation_plans set state = 'confirmed', open_marker = 1 where id = ?", [a.planId]) // making b's plan put a's away: a's is the one in force
      const stop = await w.inject({ table: 'office_assignments', event: 'insert', when: { office_id: b.office } })
      try {
        assert.equal(await w.refused(A.session, 'completeInstallation', a.group) === 'OK', false)
      } finally { await stop() }
      for (const x of [a, b]) {
        assert.equal(await w.status(x.transfer), 'arranged')
        assert.deepEqual(await holders(x.office), [x.P.userId])
        assert.equal(await userOf(x.email), null, 'no account was left behind')
      }
      assert.equal((await planState(a.planId)).state, 'confirmed')
      await w.ok(A.session, 'completeInstallation', a.group)
      assert.equal((await planState(a.planId)).state, 'done')
      assert.equal(await w.status(b.transfer), 'completed')
    })

    test('the holder was ended before the date and the seat is empty: the seat is vacant, the new person takes it, the entry says so', async () => {
      const x = await installation()
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(60)} where id = ?`, [x.P.assignment])
      await w.enqueueDue(); await w.run()
      assert.equal(await w.status(x.transfer), 'completed')
      assert.deepEqual(await holders(x.office), [await userOf(x.email)])
      const [entry] = await w.d.q("select changes from audit_entries where action = 'transfer.completed' and subject_office_id = ?", [x.office])
      assert.match(JSON.stringify(entry.changes), /outgoingEnded/)
    })

    test('somebody else was put in the seat meanwhile: HOLDER_CHANGED, nothing moves, the schedule does not try', async () => {
      const x = await installation()
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(60)} where id = ?`, [x.P.assignment])
      const other = await w.holder(x.office)
      assert.equal(await w.refused(A.session, 'completeInstallation', x.group), 'HOLDER_CHANGED')
      assert.equal(await w.status(x.transfer), 'arranged')
      assert.deepEqual(await holders(x.office), [other.userId])
      assert.equal(await userOf(x.email), null)
      assert.equal((await planState(x.planId)).state, 'confirmed')
    })

    test('two completions at once complete once', async () => {
      const x = await installation()
      const answers = await Promise.all([w.call(0, A.session, 'completeInstallation', x.group), w.call(1, A.session, 'completeInstallation', x.group)])
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers))
      assert.equal(await w.count("audit_entries where action = 'transfer.completed' and subject_office_id = ?", [x.office]), 1)
      assert.equal((await holders(x.office)).length, 1)
      assert.equal(await w.count('office_assignments where office_id = ?', [x.office]), 2)
    })

    test('a plan that is not confirmed completes nothing, by the schedule or by a person', async () => {
      const x = await installation()
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where id = ?", [x.planId])
      assert.equal(await w.enqueueDue(), false)
      assert.equal(await w.refused(A.session, 'completeInstallation', x.group), 'CHANGED')
      assert.equal(await w.status(x.transfer), 'arranged')
      await w.d.q('update office_transfers set status = \'cancelled\', open_marker = null where id = ?', [x.transfer])
    })

    test('a restore holds it; Continue, then the tick, completes it', async () => {
      const x = await installation()
      await w.d.q(`update office_transfers set held_at = ${w.d.ago(5)} where id = ?`, [x.transfer])
      assert.equal(await w.enqueueDue(), false)
      assert.equal(await w.refused(A.session, 'completeInstallation', x.group), 'NOT_READY')
      await w.ok(A.session, 'continueHeld', x.transfer)
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.equal(await w.status(x.transfer), 'completed')
    })

    test('a late tick gives the same result: three hours, then two days after the date', async () => {
      for (const seconds of [3 * 3600, 2 * 86400]) {
        const x = await installation()
        await w.d.q(`update transfer_groups set effective_at = ${w.d.ago(seconds)} where id = ?`, [x.group])
        await w.enqueueDue(); await w.run()
        assert.deepEqual(await holders(x.office), [await userOf(x.email)])
        assert.equal((await planState(x.planId)).state, 'done')
      }
    })

    test('a plan whose every office is kept has no group: the tick finishes it at its date and not before, and the plan\'s open place is free again', async () => {
      const early = await plan(null, { effective: w.d.ago(-3600) })
      assert.equal(await w.enqueueDue(), false)
      assert.equal((await planState(early)).state, 'confirmed')
      await w.d.q(`update installation_plans set effective_at = ${w.d.ago(5)} where id = ?`, [early])
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.deepEqual([(await planState(early)).state, (await planState(early)).open_marker], ['done', null])
      assert.equal(await w.count("audit_entries where actor_kind = 'schedule' and action = 'installation.done' and record_id = ?", [early]), 1)
      await plan(null, { state: 'elect' }) // the body may have another open plan now
    })

    test('the old route is not reached from here: an arranged handover is completed, sent or cancelled only with its Installation, and takes no handover of the other route into its group', async () => {
      const x = await installation({ later: true })
      assert.equal(await w.refused(A.session, 'completeNow', x.transfer), 'IN_INSTALLATION')
      assert.equal(await w.refused(A.session, 'submitTransfer', x.transfer), 'IN_INSTALLATION')
      const office = await w.office(`Other Route ${++n}`)
      assert.equal(await w.refused(A.session, 'startTransfer', { officeId: office, email: w.email(), groupId: x.group }), 'ROUTE_MISMATCH')
      const draft = (await w.ok(A.session, 'startTransfer', { officeId: office, email: w.email() })).id
      assert.equal(await w.refused(A.session, 'addToInstallation', x.group, { transferId: draft }), 'ROUTE_MISMATCH')
      assert.equal(await w.status(x.transfer), 'arranged')
    })
  })
}
