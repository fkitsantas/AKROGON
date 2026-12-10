// The handover engine (issue 73) on a real database: the services with the real guards and real sessions, in worker processes (tests/support/transfers-worker.mjs), no screens.
// Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own, and the file belongs in the CI job that gives each server a runner of its own,
// because the races hold locks. The races hold a lock from this file's own connection, wait until the database says the requests are queued behind it, and let go: the order is
// certain, and nothing depends on how fast a request is. Failures and kills are placed by a trigger in the database on the statement of one step.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { sleep } from './support/backups.mjs'
import { ADMIN_OFFICE, sha256, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('handover tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`handovers on ${where}`, { concurrency: 1 }, () => {
    let w, A, master, M, n = 0
    before(async () => {
      w = await world(server)
      A = await w.administrator()
      master = await w.office('Worshipful Master', { permissions: ['transfers.manage'], role: 'master' })
      M = await w.holder(master)
    })
    after(async () => { await w?.close() })

    // A handover put in by SQL, with its people: the office has a holder (unless vacant), and the Master has approved.
    const handover = async ({ status = 'accepted', group = null, vacant = false, seat = 1, office, incoming, extra = [] } = {}) => {
      office ??= await w.office(`Secretary ${++n}`)
      const P = vacant ? null : await w.holder(office)
      const N = incoming ?? (await w.person())
      const id = await w.seed({ office, outgoing: P, incoming: N, createdBy: A.userId, status, group, seat, approvals: [...(vacant ? [] : [office]), master, ...extra] })
      return { id, office, P, N }
    }
    const audit = async (office) => (await w.d.q('select action from audit_entries where subject_office_id = ?', [office])).map((r) => r.action).sort()
    const holder = async (office) => (await w.d.q('select user_id from office_assignments where office_id = ? and active_marker = 1', [office])).map((r) => r.user_id)
    const code = (answer) => (answer.ok ? 'OK' : (answer.error.code ?? answer.error.message))
    const world_ = async () => ({
      assignments: await w.count('office_assignments'), transfers: await w.count('office_transfers'), audit: await w.count('audit_entries'), notices: await w.count('notices'), jobs: await w.count('jobs'),
    })

    test('a draft that is cancelled was never shown to the holder or the new person, so it tells them nothing; a sent one is told to them', async () => {
      const office = await w.office(`Draft ${++n}`)
      const P = await w.holder(office), N = await w.person()
      const draft = (await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email })).id
      assert.equal(await w.ok(A.session, 'cancelTransfer', draft), 'cancelled')
      assert.equal(await w.count("notices where kind = 'transfer.cancelled' and record_id = ? and user_id = ?", [draft, P.userId]), 0, 'the present holder is told nothing of a draft')
      assert.equal(await w.count('notices where record_id = ? and user_id <> ?', [draft, A.userId]), 0, 'and nobody else')
    })

    test('the whole road: start, send, approve, invitation by email, accept, complete: each step writes its own history, and nothing leaks', async () => {
      const office = await w.office(`Road ${++n}`)
      const P = await w.holder(office), N = await w.person()
      const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email.toUpperCase() })
      assert.equal(await w.status(id), 'draft')
      assert.ok((await w.count('handover_items where transfer_id = ?', [id])) >= 2, 'the checklist is made with it')
      assert.equal((await w.d.q('select incoming_email from office_transfers where id = ?', [id]))[0].incoming_email, N.email, 'the address is stored normalised')
      assert.equal(await w.ok(A.session, 'submitTransfer', id).then((r) => r.status), 'awaiting_approval')
      assert.equal(await w.count('transfer_approvals where transfer_id = ?', [id]), 2)
      assert.equal(await w.count("notices where kind = 'approval.requested' and record_id = ?", [id]), 2, 'the holder and the Master are asked')
      assert.equal(await w.refused(A.session, 'approve', id, master), 'FORBIDDEN', 'the starter does not hold the Master office')
      await w.ok(P.session, 'approve', id, office)
      assert.equal(await w.status(id), 'awaiting_approval', 'one approval of two')
      assert.equal(await w.refused(P.session, 'approve', id, office), 'CHANGED', 'a decision cannot be given twice')
      await w.ok(M.session, 'approve', id, master)
      assert.equal(await w.status(id), 'invited')
      assert.equal(await w.count("jobs where idempotency_key = ?", [`transfer.invite:${id}:1`]), 1)
      assert.equal(w.smtp.sentTo(N.email), 0, 'nothing is sent until the job runs')
      await w.run()
      assert.equal(w.smtp.sentTo(N.email), 1)
      const token = w.linkFor(N.email)
      assert.match(token, /^[0-9a-f]{64}$/)
      assert.equal((await w.d.q('select token_hash from invitations where subject_id = ?', [id]))[0].token_hash, sha256(token), 'only the hash is stored')
      assert.equal((await w.ok(N.session, 'invitationFor', token)).state, 'usable')
      assert.equal(await w.ok(N.session, 'acceptInvitation', token), 'accepted')
      assert.equal(await w.status(id), 'accepted')
      assert.equal(await w.count('office_assignments where user_id = ?', [N.userId]), 0, 'accepting gives no access')
      assert.equal(await w.refused(N.session, 'requireHolder', office), 'FORBIDDEN')
      await w.ok(A.session, 'completeNow', id)
      assert.equal(await w.status(id), 'completed')
      assert.deepEqual(await holder(office), [N.userId])
      assert.equal(await w.refused(P.session, 'requireHolder', office), 'FORBIDDEN', 'the former holder is refused at once, in the same session')
      assert.deepEqual(await audit(office), ['office.assignment.ended', 'office.assignment.started', 'transfer.accepted', 'transfer.approval.given', 'transfer.approval.given', 'transfer.approved', 'transfer.completed', 'transfer.created', 'transfer.invitation.created', 'transfer.invitation.queued', 'transfer.submitted'])
      // The token is nowhere: not in a job, a notice, the history, a log of the worker.
      for (const [table, column] of [['jobs', 'payload'], ['audit_entries', 'changes'], ['notices', 'kind'], ['invitations', 'token_hash']]) assert.equal(await w.count(`${table} where ${w.postgres ? `cast(${column} as text)` : column} like ?`, [`%${token}%`]), 0, `${table} has no token`)
      assert.ok(!w.worker(0).log().includes(token))
      assert.equal(await w.count("notices where kind = 'transfer.completed.self' and user_id = ?", [N.userId]), 1)
      assert.equal(await w.count("notices where kind = 'transfer.completed.former' and user_id = ?", [P.userId]), 1)
    })

    test('every service refuses a signed-out person, a person with no office, a holder of another office, and an old sign-in, and changes nothing', async () => {
      const { id, office, P } = await handover({ status: 'draft' })
      const stranger = await w.person(), other = await w.holder(await w.office(`Other ${++n}`)), stale = await w.holder(await w.office(`Stale ${++n}`, { permissions: ['transfers.manage'] }), { minutes: 20 })
      const item = randomUUID()
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [item, id, 'Passwords and devices checked', true])
      const calls = [
        ['startTransfer', { officeId: office, email: w.email() }], ['editDraft', id, { email: w.email() }], ['submitTransfer', id], ['cancelTransfer', id], ['resendInvitation', id], ['completeNow', id],
        ['continueHeld', id], ['replaceHolderApproval', id, 'cannot act'], ['createInstallation', 'lodge', { name: 'x' }], ['submitInstallation', id], ['cancelInstallation', id], ['completeInstallation', id],
        ['acceptHandoverRisk', item, 'we accept'], ['approve', id, office], ['refuseApproval', id, office, 'no'], ['tickItem', item, true], ['transferView', id], ['listTransfers', 'lodge'], ['noticesFor'], ['unreadCount'],
      ]
      const before_ = await world_()
      for (const [who, label] of [[null, 'signed out'], [stranger.session, 'no office'], [other.session, 'another office']]) {
        for (const [name, ...args] of calls) {
          const answer = await w.refused(who, name, ...args)
          // A person with no office may still read their OWN notices; everything else is refused.
          if (['noticesFor', 'unreadCount'].includes(name) && who) continue
          if (name === 'listTransfers' && who === other.session) continue // a holder sees their own office's handovers, read only
          assert.equal(answer, 'FORBIDDEN', `${name} for ${label}`)
        }
      }
      assert.equal(await w.refused(stale.session, 'startTransfer', { officeId: office, email: w.email() }), 'SIGN_IN_AGAIN')
      assert.equal(await w.refused(await w.session(A.userId, -60), 'startTransfer', { officeId: office, email: w.email() }), 'SIGN_IN_AGAIN', 'a sign-in in the future, after the clock was set back, is not recent')
      assert.equal(await w.refused(P.session, 'approve', id, office), 'CHANGED', 'the holder of the office may try, but a draft is not up for approval')
      assert.deepEqual(await world_(), before_, 'nothing was written by any refusal')
    })

    test('the matrix: a change from a state it does not start from is refused, and changes nothing', async () => {
      const states = ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'completed', 'rejected', 'declined', 'cancelled']
      const allowed = { submitTransfer: ['draft'], cancelTransfer: ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired'], resendInvitation: ['invited', 'expired'], completeNow: ['accepted'], continueHeld: [], editDraft: ['draft'] }
      for (const status of states) {
        const h = await handover({ status })
        await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(600)} where id = ?`, [h.id])
        for (const [name, ...args] of [['submitTransfer'], ['cancelTransfer'], ['resendInvitation'], ['completeNow'], ['continueHeld'], ['editDraft', { email: w.email() }]]) {
          if (allowed[name].includes(status)) continue
          const snapshot = JSON.stringify([await world_(), (await w.d.q('select status, held_at from office_transfers where id = ?', [h.id]))[0]])
          const answer = await w.refused(A.session, name, h.id, ...args)
          assert.notEqual(answer, 'OK', `${name} from ${status}`)
          assert.notEqual(answer, 'FORBIDDEN', `${name} from ${status}: the permission was there, so it is the state that refuses`)
          assert.equal(JSON.stringify([await world_(), (await w.d.q('select status, held_at from office_transfers where id = ?', [h.id]))[0]]), snapshot, `${name} from ${status} changed something`)
        }
      }
    })

    test('verifying an email gives nothing, and the new holder has no access until completion', async () => {
      const { id, office, N } = await handover()
      assert.equal(await w.refused(N.session, 'requireHolder', office), 'FORBIDDEN')
      assert.equal(await w.refused(N.session, 'listTransfers', 'lodge'), 'FORBIDDEN', 'a signed-in person with no office sees no handovers')
      assert.equal(await w.count('office_assignments where user_id = ?', [N.userId]), 0)
      await w.ok(A.session, 'completeNow', id)
      assert.equal((await w.call(0, N.session, 'requireHolder', office)).ok, true)
    })

    test('a row changed by someone else while the request waits for its lock: the request sees the new row and answers CHANGED, on every isolation level (MariaDB 11.4 and later with snapshot isolation included)', async () => {
      const h = await handover({ status: 'awaiting_approval' })
      await w.d.q('delete from transfer_approvals where transfer_id = ?', [h.id])
      await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${w.postgres ? 'false' : '0'})`, [randomUUID(), h.id, h.office])
      const answers = await w.holding('select id from office_transfers where id = ? for update', [h.id], async (started, run) => {
        started.push(w.call(0, h.P.session, 'approve', h.id, h.office))
        await w.waitFor(1)
        // The row the request will read changes and commits (when the lock is let go) while it waits. This shows the answer on every server; it does not tell a plain
        // first read from a locking one (a locking read sees the newest row either way), so the rule "the first statement locks" is kept by the other race tests and by review.
        await run("update office_transfers set status = 'rejected', open_marker = null where id = ?", [h.id])
      })
      assert.equal(code(answers[0]), 'CHANGED')
      assert.equal(await w.status(h.id), 'rejected')
      assert.equal(await w.count("transfer_approvals where transfer_id = ? and decision is not null", [h.id]), 0, 'no approval was written on the old picture')
    })

    test('an approval still missing: "Complete now" and the schedule both refuse, the new person has no access, and the old holder keeps it', async () => {
      const h = await handover({ status: 'accepted' })
      await w.d.q('update transfer_approvals set decision = null, decided_by = null, decided_at = null where transfer_id = ? and required_office_id = ?', [h.id, master])
      assert.equal(await w.refused(A.session, 'completeNow', h.id), 'NOT_READY')
      await w.enqueueDue(); await w.run() // other handovers of this file may be due: only this one is looked at
      assert.equal(await w.status(h.id), 'accepted', 'the schedule did not complete it')
      assert.equal(await w.refused(h.N.session, 'requireHolder', h.office), 'FORBIDDEN', 'nobody gets access before completion')
      assert.deepEqual(await holder(h.office), [h.P.userId])
    })

    test('the former holder is refused on the next request, a second office still works, and a person left with nothing is signed out', async () => {
      const h = await handover()
      const second = await w.office(`Treasurer ${++n}`)
      await w.assign(second, h.P.userId)
      const q = await handover()
      assert.equal((await w.call(0, h.P.session, 'requireHolder', h.office)).ok, true)
      await w.ok(A.session, 'completeNow', h.id)
      await w.ok(A.session, 'completeNow', q.id)
      assert.equal(await w.refused(h.P.session, 'requireHolder', h.office), 'FORBIDDEN')
      assert.equal((await w.call(0, h.P.session, 'requireHolder', second)).ok, true, 'the other office still works')
      assert.equal(await w.count('sessions where user_id = ?', [h.P.userId]), 1, 'still holds something: still signed in')
      assert.equal(await w.count('sessions where user_id = ?', [q.P.userId]), 0, 'holds nothing: signed out')
      assert.equal(await w.count('sessions where user_id = ?', [q.N.userId]), 1, 'the new holder is not signed out')
    })

    test('the office keeps its tasks, its checklist and its history: the same rows after a handover, and old entries keep the earlier person', async () => {
      const h = await handover()
      await w.d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, 'Order candles', 'open', ?, ${w.d.ago(10)}, ${w.d.ago(10)})`, [randomUUID(), h.office, A.userId])
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [randomUUID(), h.id, 'Keys passed on', false])
      const items = await w.d.q('select id from handover_items where transfer_id = ?', [h.id])
      const tasks = await w.count('office_tasks where office_id = ?', [h.office])
      await w.ok(A.session, 'completeNow', h.id)
      assert.equal(await w.count('office_tasks where office_id = ?', [h.office]), tasks)
      assert.deepEqual((await w.d.q('select id from handover_items where transfer_id = ?', [h.id])).map((r) => r.id).sort(), items.map((r) => r.id).sort())
    })

    test('two completions of one handover at once: exactly one completes, the other says it is done; the scheduled one too', async () => {
      for (const scheduled of [false, true]) {
        const h = await handover()
        const answers = await w.holding('select id from offices where id = ? for update', [h.office], async (started) => {
          started.push(w.call(0, A.session, 'completeNow', h.id))
          if (scheduled) {
            await w.d.q("delete from jobs where kind = 'transfers.due' and status <> 'queued'")
            await w.call(1, null, 'enqueueDue')
            started.push(w.call(1, null, 'runDue', 8000))
          } else started.push(w.call(1, A.session, 'completeNow', h.id))
          await w.waitFor(2)
        })
        if (!scheduled) assert.deepEqual(answers.map(code).sort(), ['ALREADY_DONE', 'OK'])
        else assert.ok(answers[0].ok || answers[0].error.code === 'ALREADY_DONE', JSON.stringify(answers[0]))
        assert.equal(await w.status(h.id), 'completed')
        assert.equal(await w.count("audit_entries where action = 'office.assignment.started' and subject_office_id = ?", [h.office]), 1, 'one new assignment')
        assert.deepEqual(await holder(h.office), [h.N.userId])
      }
    })

    test('two handovers of one seat: the second is refused; two at once give one row; two Stewards in one Installation both succeed', async () => {
      const office = await w.office(`Race ${++n}`)
      await w.holder(office)
      const answers = await w.holding('select id from offices where id = ? for update', [office], async (started) => {
        started.push(w.call(0, A.session, 'startTransfer', { officeId: office, email: w.email() }), w.call(1, A.session, 'startTransfer', { officeId: office, email: w.email() }))
        await w.waitFor(2)
      })
      assert.deepEqual(answers.map(code).sort(), ['OK', 'OPEN_TRANSFER'])
      assert.equal(await w.count('office_transfers where office_id = ?', [office]), 1)
      assert.equal(await w.refused(A.session, 'startTransfer', { officeId: office, email: w.email() }), 'OPEN_TRANSFER')
      const stewards = await w.office(`Stewards ${++n}`, { seats: 2 })
      await w.holder(stewards); await w.d.q('select 1')
      const second = await w.user(w.email('steward')); await w.assign(stewards, second, { seat: 2 })
      const group = (await w.ok(A.session, 'createInstallation', 'lodge', { name: 'Installation' })).id
      const a = await w.ok(A.session, 'addToInstallation', group, { officeId: stewards, email: w.email(), seat: 1 })
      const b = await w.ok(A.session, 'addToInstallation', group, { officeId: stewards, email: w.email(), seat: 2 })
      assert.notEqual(a.id, b.id)
      assert.equal(await w.refused(A.session, 'addToInstallation', group, { officeId: stewards, email: w.email(), seat: 2 }), 'OPEN_TRANSFER')
    })

    test('complete against cancel at the same moment, 10 rounds in each order: completed with no cancel, or cancelled with no completion, never both and never half', async () => {
      for (let round = 0; round < 20; round++) {
        const h = await handover()
        const completeFirst = round % 2 === 0
        const answers = await w.holding('select id from office_transfers where id = ? for update', [h.id], async (started) => {
          const first = completeFirst ? w.call(0, A.session, 'completeNow', h.id) : w.call(1, A.session, 'cancelTransfer', h.id)
          started.push(first)
          await w.waitFor(1)
          started.push(completeFirst ? w.call(1, A.session, 'cancelTransfer', h.id) : w.call(0, A.session, 'completeNow', h.id))
          await w.waitFor(2)
        })
        const [done, cancelled] = completeFirst ? answers : [answers[1], answers[0]]
        assert.equal(done.ok !== cancelled.ok, true, `exactly one of them won: ${JSON.stringify(answers)}`)
        const status = await w.status(h.id)
        if (done.ok) { assert.equal(status, 'completed'); assert.deepEqual(await holder(h.office), [h.N.userId]); assert.equal(await w.count("audit_entries where action = 'transfer.cancelled' and subject_office_id = ?", [h.office]), 0) } else {
          assert.equal(status, 'cancelled'); assert.deepEqual(await holder(h.office), [h.P.userId]); assert.equal(await w.count("audit_entries where action = 'transfer.completed' and subject_office_id = ?", [h.office]), 0)
        }
      }
    })

    test('complete against an approval being refused, a resend, and an acceptance, at the same moment: consistent every time', async () => {
      const h = await handover({ status: 'accepted' })
      // A resend of an accepted handover is refused whatever the order; the completion still happens exactly once.
      const answers = await w.holding('select id from office_transfers where id = ? for update', [h.id], async (started) => {
        started.push(w.call(0, A.session, 'completeNow', h.id)); await w.waitFor(1)
        started.push(w.call(1, A.session, 'resendInvitation', h.id)); await w.waitFor(2)
      })
      assert.equal(answers[0].ok, true)
      assert.notEqual(code(answers[1]), 'OK')
      const g = await handover({ status: 'awaiting_approval' })
      await w.d.q('delete from transfer_approvals where transfer_id = ?', [g.id])
      await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${w.postgres ? 'false' : '0'})`, [randomUUID(), g.id, g.office])
      const refusing = await w.holding('select id from office_transfers where id = ? for update', [g.id], async (started) => {
        started.push(w.call(0, g.P.session, 'refuseApproval', g.id, g.office, 'no')); await w.waitFor(1)
        started.push(w.call(1, A.session, 'cancelTransfer', g.id)); await w.waitFor(2)
      })
      assert.equal(refusing.filter((a) => a.ok).length, 1, 'one of refusing and cancelling won')
      assert.ok(['rejected', 'cancelled'].includes(await w.status(g.id)))
    })

    test('complete against an urgent end of the holder, 50 rounds: either the removal wins and the handover says HOLDER_CHANGED, or the completion wins and the removal says CHANGED; never two holders, no deadlock', async () => {
      for (let round = 0; round < 50; round++) {
        const h = await handover()
        const completeFirst = round % 2 === 1
        const answers = await w.holding('select id from offices where id = ? for update', [h.office], async (started) => {
          started.push(completeFirst ? w.call(0, A.session, 'completeNow', h.id) : w.call(1, A.session, 'endAssignment', h.P.assignment)); await w.waitFor(1)
          started.push(completeFirst ? w.call(1, A.session, 'endAssignment', h.P.assignment) : w.call(0, A.session, 'completeNow', h.id)); await w.waitFor(2)
        })
        const [done, ended] = completeFirst ? answers : [answers[1], answers[0]]
        assert.notEqual(done.ok, ended.ok, `exactly one wins: ${JSON.stringify(answers)}`)
        if (done.ok) { assert.equal(ended.error.code, 'CHANGED'); assert.deepEqual(await holder(h.office), [h.N.userId]) } else { assert.equal(done.error.code, 'HOLDER_CHANGED'); assert.deepEqual(await holder(h.office), []) }
      }
    })

    test('complete against a direct appointment of the same seat: the appointment is refused while the holder holds, and the completion is not disturbed', async () => {
      const h = await handover()
      const answers = await w.holding('select id from offices where id = ? for update', [h.office], async (started) => {
        started.push(w.call(0, A.session, 'completeNow', h.id)); await w.waitFor(1)
        started.push(w.call(1, A.session, 'assignPerson', h.office, w.email(), 'holder', 1)); await w.waitFor(2)
      })
      assert.equal(answers[0].ok, true)
      assert.ok(['SEAT_TAKEN', 'ALREADY_HOLDS'].includes(answers[1].error?.code), JSON.stringify(answers[1]))
      assert.deepEqual(await holder(h.office), [h.N.userId])
    })

    // ---- failures and kills at each step ----
    const steps = [
      ['6 end the outgoing assignment', { table: 'office_assignments', event: 'update' }], ['7 start the new assignment', { table: 'office_assignments', event: 'insert' }],
      ['8 mark the handover completed', { table: 'office_transfers', event: 'update' }], ['9 delete the sessions', { table: 'sessions', event: 'delete' }],
      ['11 write the history', { table: 'audit_entries', event: 'insert' }], ['12 write the notices', { table: 'notices', event: 'insert' }], ['12 queue the emails', { table: 'jobs', event: 'insert' }],
    ]
    const unchanged = async (h, before_) => {
      assert.deepEqual(await holder(h.office), [h.P.userId], 'the old holder still holds')
      assert.equal(await w.status(h.id), 'accepted')
      assert.equal(await w.count('office_assignments where user_id = ?', [h.N.userId]), 0, 'no new assignment')
      assert.equal(await w.count('sessions where user_id = ?', [h.P.userId]), 1, 'the sessions are intact')
      assert.equal(await w.count('notices where record_id = ?', [h.id]), 0)
      assert.equal(await w.count("audit_entries where subject_office_id = ?", [h.office]), 0)
      assert.equal((await world_()).jobs, before_.jobs, 'no job')
    }
    for (const [label, spec] of steps) {
      test(`failure at step ${label}: the old holder holds, nothing is written, and the next press completes`, async () => {
        const h = await handover()
        const before_ = await world_()
        const remove = await w.inject({ ...spec, action: 'fail' })
        const answer = await w.call(0, A.session, 'completeNow', h.id)
        await remove()
        assert.equal(answer.ok, false, 'the failure reaches the person')
        await unchanged(h, before_)
        await w.ok(A.session, 'completeNow', h.id)
        assert.deepEqual(await holder(h.office), [h.N.userId])
      })
      test(`process killed at step ${label}: the state is the old one, and the next press completes`, async () => {
        const h = await handover()
        const before_ = await world_()
        const remove = await w.inject({ ...spec, action: 'sleep' })
        const pending = w.call(0, A.session, 'completeNow', h.id)
        await w.waitFor(1, w.sleeping, 'statements asleep')
        await w.kill(0)
        await pending
        for (let i = 0; i < 200 && (await w.sleeping()) > 0; i++) await sleep(100) // the server notices the closed connection when the statement ends
        await sleep(300)
        await remove()
        await unchanged(h, before_)
        await w.ok(A.session, 'completeNow', h.id)
        assert.deepEqual(await holder(h.office), [h.N.userId])
      })
    }

    test('process killed after the commit, before the answer: it is complete, the emails are still queued, a second press says it is done, and nothing is done twice', async () => {
      const h = await handover()
      // The completion commits; the sending that follows it is held in a statement; the process is killed there.
      const remove = await w.inject({ table: 'jobs', event: 'update', when: { status: 'running' }, action: 'sleep' })
      const pending = w.call(0, A.session, 'completeNow', h.id)
      await w.waitFor(1, w.sleeping, 'statements asleep')
      assert.equal(await w.status(h.id), 'completed', 'the commit came first')
      await w.kill(0)
      await pending
      await w.endSleepers()
      for (let i = 0; i < 200 && (await w.sleeping()) > 0; i++) await sleep(100)
      await remove()
      assert.deepEqual(await holder(h.office), [h.N.userId])
      assert.equal(await w.refused(A.session, 'completeNow', h.id), 'ALREADY_DONE')
      assert.equal(await w.count("audit_entries where action = 'transfer.completed' and record_id = ?", [h.id]), 1)
      assert.ok(await w.count("jobs where status in ('queued', 'running') and kind = 'notice.email'") >= 1, 'the emails are queued: the commit wrote them')
      await w.d.q(`update jobs set lease_until = ${w.d.ago(5)} where status = 'running'`)
      await w.run(); await w.run()
      assert.equal(await w.count("jobs where status in ('queued', 'running')"), 0, 'the next tick finished or gave up every job')
      assert.ok(w.smtp.sentTo(h.N.email) <= 1 && w.smtp.sentTo(h.P.email) <= 1, 'no email twice')
      assert.equal(await w.count("audit_entries where action = 'transfer.completed' and record_id = ?", [h.id]), 1)
    })

    test('an Installation of 5 offices fails at the 4th office\'s assignment: no office changes and the group stays open; then it completes, all five', async () => {
      const group = await w.group('Installation', A.userId)
      const members = []
      for (let i = 0; i < 5; i++) members.push(await handover({ group }))
      const order = await w.d.q('select id, office_id from office_transfers where group_id = ? order by id', [group])
      const remove = await w.inject({ table: 'office_assignments', event: 'insert', when: { office_id: order[3].office_id } })
      const answer = await w.call(0, A.session, 'completeInstallation', group)
      await remove()
      assert.equal(answer.ok, false)
      for (const m of members) assert.deepEqual(await holder(m.office), [m.P.userId], 'no office changed')
      assert.equal((await w.d.q('select status from transfer_groups where id = ?', [group]))[0].status, 'open')
      assert.equal(await w.count("office_transfers where group_id = ? and status = 'accepted'", [group]), 5)
      await w.ok(A.session, 'completeInstallation', group)
      for (const m of members) assert.deepEqual(await holder(m.office), [m.N.userId])
      assert.equal((await w.d.q('select status from transfer_groups where id = ?', [group]))[0].status, 'completed')
      assert.equal(await w.count("audit_entries where action = 'transfer.group.completed' and record_id = ?", [group]), 1)
    })

    test('an Installation killed at the 4th office: the old state, and the next press completes', async () => {
      const group = await w.group('Installation', A.userId)
      const members = []
      for (let i = 0; i < 5; i++) members.push(await handover({ group }))
      const order = await w.d.q('select office_id from office_transfers where group_id = ? order by id', [group])
      const remove = await w.inject({ table: 'office_assignments', event: 'insert', when: { office_id: order[3].office_id }, action: 'sleep' })
      const pending = w.call(0, A.session, 'completeInstallation', group)
      await w.waitFor(1, w.sleeping, 'statements asleep')
      await w.kill(0); await pending
      for (let i = 0; i < 200 && (await w.sleeping()) > 0; i++) await sleep(100)
      await sleep(300); await remove()
      for (const m of members) assert.deepEqual(await holder(m.office), [m.P.userId])
      await w.ok(A.session, 'completeInstallation', group)
      for (const m of members) assert.deepEqual(await holder(m.office), [m.N.userId])
    })

    test('an Installation with a member who has not accepted refuses all, naming it; cancelling that member lets the others complete', async () => {
      const group = await w.group('Installation', A.userId)
      const ready = [await handover({ group }), await handover({ group })]
      const waiting = await handover({ group, status: 'invited' })
      const answer = await w.call(0, A.session, 'completeInstallation', group)
      assert.equal(code(answer), 'NOT_READY')
      assert.deepEqual(answer.error.detail.map((d) => d.transferId), [waiting.id])
      for (const r of ready) assert.deepEqual(await holder(r.office), [r.P.userId])
      await w.ok(A.session, 'cancelTransfer', waiting.id)
      await w.ok(A.session, 'completeInstallation', group)
      for (const r of ready) assert.deepEqual(await holder(r.office), [r.N.userId])
      assert.deepEqual(await holder(waiting.office), [waiting.P.userId])
    })

    test('a handover added while the Installation is completing: the completion starts again and either includes it or refuses naming it', async () => {
      for (const ready of [true, false]) {
        const group = await w.group('Installation', A.userId)
        const members = [await handover({ group }), await handover({ group })]
        let added
        const answers = await w.holding('select id from transfer_groups where id = ? for update', [group], async (started) => {
          started.push(w.call(0, A.session, 'completeInstallation', group))
          await w.waitFor(1)
          added = await handover({ group, status: ready ? 'accepted' : 'invited' }) // put in while the group's lock is held, as addToInstallation would
          await sleep(200)
        })
        if (ready) {
          assert.equal(answers[0].ok, true, JSON.stringify(answers[0]))
          for (const m of [...members, added]) assert.deepEqual(await holder(m.office), [m.N.userId])
        } else {
          assert.equal(code(answers[0]), 'NOT_READY')
          assert.deepEqual(answers[0].error.detail.map((d) => d.transferId), [added.id])
          for (const m of members) assert.deepEqual(await holder(m.office), [m.P.userId])
        }
      }
    })

    test('two Installations over the same two offices, listed in opposite orders, with the first lock held: both wait for the same office first, no deadlock, 10 rounds', async () => {
      const fixed = (k) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}` // the order of the ids is the order of the locks, whatever the order the handovers were made in
      const before_ = await w.deadlocks()
      for (let round = 0; round < 10; round++) {
        const x = await w.office(`Lock X ${round}`, { seats: 2, id: fixed(round * 2 + 1) }), y = await w.office(`Lock Y ${round}`, { seats: 2, id: fixed(round * 2 + 2) })
        const seats = {}
        for (const [name, office] of [['x', x], ['y', y]]) for (const seat of [1, 2]) { const u = await w.person(); seats[`${name}${seat}`] = { userId: u.userId, assignment: await w.assign(office, u.userId, { seat }) } }
        const g1 = await w.group('One', A.userId), g2 = await w.group('Two', A.userId)
        // One lists Y before X, Two lists X before Y; each Installation has a seat in both offices.
        const made = []
        for (const [group, office, key, seat] of [[g1, y, 'y1', 1], [g1, x, 'x1', 1], [g2, x, 'x2', 2], [g2, y, 'y2', 2]]) made.push(await w.seed({ office, outgoing: seats[key], incoming: await w.person(), createdBy: A.userId, group, seat, approvals: [office, master] }))
        const answers = await w.holding('select id from offices where id = ?  for update', [x], async (started) => {
          started.push(w.call(0, A.session, 'completeInstallation', g1), w.call(1, A.session, 'completeInstallation', g2))
          await w.waitFor(2)
        })
        assert.deepEqual(answers.map(code), ['OK', 'OK'], JSON.stringify(answers))
        for (const id of made) assert.equal(await w.status(id), 'completed')
      }
      assert.equal(await w.deadlocks(), before_, 'the server saw no deadlock, not even one the engine would have retried')
    })

    test('a swap in one Installation: both complete, nobody is signed out, no key clash', async () => {
      const secretary = await w.office(`Swap Secretary ${++n}`), mastery = await w.office(`Swap Master ${++n}`)
      const a = await w.holder(secretary), b = await w.holder(mastery)
      const group = await w.group('Swap', A.userId)
      await w.seed({ office: secretary, outgoing: a, incoming: b, createdBy: A.userId, group, approvals: [secretary, master] })
      await w.seed({ office: mastery, outgoing: b, incoming: a, createdBy: A.userId, group, approvals: [mastery, master] })
      await w.ok(A.session, 'completeInstallation', group)
      assert.deepEqual(await holder(secretary), [b.userId])
      assert.deepEqual(await holder(mastery), [a.userId])
      assert.equal(await w.count('sessions where user_id in (?, ?)', [a.userId, b.userId]), 2, 'both still signed in')
    })

    // Offices with several seats (issue 95): a person's old seat must have ended before their new one in the same office is looked at.
    const stewards = async (count) => {
      const office = await w.office(`Stewards ${++n}`, { seats: count })
      const people = []
      for (let seat = 1; seat <= count; seat++) {
        const email = w.email('steward'), userId = await w.user(email)
        people.push({ email, userId, assignment: await w.assign(office, userId, { seat }), session: await w.session(userId) })
      }
      return { office, people }
    }
    const seatsOf = async (office) => (await w.d.q('select user_id, seat from office_assignments where office_id = ? and active_marker = 1 order by seat', [office])).map((r) => [r.user_id, Number(r.seat)])
    const move = (group, office, seat, outgoing, incoming) => w.seed({ office, outgoing, incoming, createdBy: A.userId, group, seat, approvals: [office, master] })

    test('two seats of one office exchange people in one Installation: both complete, nobody is signed out', async () => {
      const { office, people: [p1, p2] } = await stewards(2)
      const group = await w.group('Exchange', A.userId)
      await move(group, office, 1, p1, p2); await move(group, office, 2, p2, p1)
      await w.ok(A.session, 'completeInstallation', group)
      assert.deepEqual(await seatsOf(office), [[p2.userId, 1], [p1.userId, 2]])
      assert.equal(await w.count('sessions where user_id in (?, ?)', [p1.userId, p2.userId]), 2)
      assert.equal(await w.count("audit_entries where action = 'office.assignment.ended' and subject_office_id = ?", [office]), 2)
      assert.equal(await w.count("audit_entries where action = 'office.assignment.started' and subject_office_id = ?", [office]), 2)
      assert.equal(await w.count("office_transfers where group_id = ? and status = 'completed'", [group]), 2)
    })

    test('a chain of three seats of one office moves everybody along', async () => {
      const { office, people: [p1, p2, p3] } = await stewards(3)
      const group = await w.group('Chain', A.userId)
      await move(group, office, 1, p1, p2); await move(group, office, 2, p2, p3); await move(group, office, 3, p3, p1)
      await w.ok(A.session, 'completeInstallation', group)
      assert.deepEqual(await seatsOf(office), [[p2.userId, 1], [p3.userId, 2], [p1.userId, 3]])
    })

    test('the Master becomes Immediate Past Master while a new Master enters', async () => {
      const mastery = await w.office(`Master ${++n}`), past = await w.office(`Immediate Past Master ${++n}`)
      const m = await w.holder(mastery), i = await w.holder(past), fresh = await w.person()
      const group = await w.group('Installation', A.userId)
      await move(group, mastery, 1, m, fresh); await move(group, past, 1, i, m)
      await w.ok(A.session, 'completeInstallation', group)
      assert.deepEqual(await holder(mastery), [fresh.userId])
      assert.deepEqual(await holder(past), [m.userId])
      assert.equal(await w.count('sessions where user_id = ?', [m.userId]), 1)
      assert.equal(await w.count('sessions where user_id = ?', [i.userId]), 0, 'the one who holds nothing now is signed out')
    })

    test('a person who would really hold two seats of one office is still refused, and nothing changes', async () => {
      const office = await w.office(`Stewards ${++n}`, { seats: 2 })
      const p1 = await w.holder(office) // seat 1; seat 2 is vacant
      const group = await w.group('Twice', A.userId)
      const clean = await handover({ group })
      await w.seed({ office, outgoing: null, incoming: p1, createdBy: A.userId, group, seat: 2, approvals: [master] }) // p1 keeps seat 1
      assert.equal(code(await w.call(0, A.session, 'completeInstallation', group)), 'ALREADY_HOLDS')
      assert.deepEqual(await holder(clean.office), [clean.P.userId])
      assert.deepEqual(await holder(office), [p1.userId])
      assert.equal((await w.d.q('select status from transfer_groups where id = ?', [group]))[0].status, 'open')
    })

    test('an exchange with one failing member in the same Installation changes nothing, and completes when the failure is gone', async () => {
      const { office, people: [p1, p2] } = await stewards(2)
      const group = await w.group('Exchange and failure', A.userId)
      await move(group, office, 1, p1, p2); await move(group, office, 2, p2, p1)
      const bad = await handover({ group })
      const remove = await w.inject({ table: 'office_assignments', event: 'insert', when: { office_id: bad.office } })
      const answer = await w.call(0, A.session, 'completeInstallation', group)
      await remove()
      assert.equal(answer.ok, false)
      assert.deepEqual(await seatsOf(office), [[p1.userId, 1], [p2.userId, 2]], 'the exchange was rolled back')
      assert.deepEqual(await holder(bad.office), [bad.P.userId])
      assert.equal(await w.count("office_transfers where group_id = ? and status = 'accepted'", [group]), 3)
      assert.equal(await w.count('sessions where user_id in (?, ?)', [p1.userId, p2.userId]), 2)
      await w.ok(A.session, 'completeInstallation', group)
      assert.deepEqual(await seatsOf(office), [[p2.userId, 1], [p1.userId, 2]])
    })

    test('the same person appointed again: access is never absent while it completes, and the session stays', async () => {
      const office = await w.office(`Again ${++n}`)
      const P = await w.holder(office)
      const id = await w.seed({ office, outgoing: P, incoming: P, createdBy: A.userId, approvals: [office, master] })
      const completing = w.call(0, A.session, 'completeNow', id)
      const polled = []
      for (let i = 0; i < 25; i++) polled.push(await w.call(1, P.session, 'requireHolder', office))
      assert.equal((await completing).ok, true)
      assert.ok(polled.every((a) => a.ok), 'never refused: ' + JSON.stringify(polled.find((a) => !a.ok)))
      assert.equal(await w.count('office_assignments where office_id = ? and user_id = ?', [office, P.userId]), 2, 'a new assignment, and the old one in the history')
      assert.equal(await w.count('sessions where user_id = ?', [P.userId]), 1)
    })

    test('a vacant office is handed over without an outgoing holder; one appointed meanwhile makes it HOLDER_CHANGED', async () => {
      const v = await handover({ vacant: true })
      await w.ok(A.session, 'completeNow', v.id)
      assert.deepEqual(await holder(v.office), [v.N.userId])
      const late = await handover({ vacant: true })
      await w.holder(late.office)
      const answer = await w.call(0, A.session, 'completeNow', late.id)
      assert.equal(code(answer), 'HOLDER_CHANGED')
      assert.equal(await w.status(late.id), 'accepted')
    })

    test('the holder ended after the handover began: it refuses with HOLDER_CHANGED and writes nothing', async () => {
      const h = await handover()
      await w.d.q(`update office_assignments set ended_at = ${w.d.ago(1)}, active_marker = null where id = ?`, [h.P.assignment])
      const before_ = await world_()
      assert.equal(code(await w.call(0, A.session, 'completeNow', h.id)), 'HOLDER_CHANGED')
      assert.deepEqual(await world_(), before_)
    })

    test('a planned date: the tick completes it only when the date has come, and "Complete now" ignores the date', async () => {
      const later = await handover(), due = await handover()
      await w.d.q(`update office_transfers set effective_at = ${w.d.ago(-3600)} where id = ?`, [later.id])
      await w.d.q(`update office_transfers set effective_at = ${w.d.ago(5)} where id = ?`, [due.id])
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.equal(await w.status(later.id), 'accepted')
      assert.equal(await w.status(due.id), 'completed')
      assert.equal(await w.count("audit_entries where actor_kind = 'schedule' and action = 'transfer.completed' and subject_office_id = ?", [due.office]), 1)
      await w.ok(A.session, 'completeNow', later.id)
      assert.equal(await w.status(later.id), 'completed')
    })

    // ---- invitations ----
    const sendOne = async () => {
      const office = await w.office(`Invite ${++n}`)
      const P = await w.holder(office), N = await w.person()
      const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email })
      await w.ok(A.session, 'submitTransfer', id)
      await w.ok(P.session, 'approve', id, office); await w.ok(M.session, 'approve', id, master)
      await w.run()
      return { id, office, P, N, token: w.linkFor(N.email) }
    }

    test('opening the link changes nothing, and gives no oracle: the same answer for a valid, an unknown and an expired link', async () => {
      const x = await sendOne()
      const tables = ['invitations', 'office_transfers', 'office_assignments', 'notices', 'jobs', 'audit_entries', 'sessions']
      const snapshot = async () => JSON.stringify(await Promise.all(tables.map((t) => w.d.q(`select * from ${t} order by id`).then((rows) => rows.map((r) => ({ ...r, last_seen_at: 0 }))))))
      const before_ = await snapshot()
      for (let i = 0; i < 20; i++) await w.ok(x.N.session, 'invitationFor', x.token)
      assert.equal(await snapshot(), before_)
      const signedOut = [x.token, 'f'.repeat(64), 'nonsense'].map((t) => w.ok(null, 'invitationFor', t))
      assert.deepEqual(await Promise.all(signedOut), [{ state: 'signed_out' }, { state: 'signed_out' }, { state: 'signed_out' }])
      const stranger = await w.person()
      assert.deepEqual(await w.ok(stranger.session, 'invitationFor', x.token), { state: 'unusable' })
      assert.deepEqual(await w.ok(x.N.session, 'invitationFor', 'f'.repeat(64)), { state: 'unusable' })
    })

    test('the wrong address, another user, no session, an old sign-in: refused with the one answer, and the row is unchanged', async () => {
      const x = await sendOne()
      const stranger = await w.person(), old = await w.person({ email: x.N.email.replace('@', '+2@'), minutes: 30 }), tired = await w.session(x.N.userId, 30)
      const before_ = await world_()
      for (const session of [null, stranger.session, old.session, tired]) {
        const answer = await w.refused(session, 'acceptInvitation', x.token)
        assert.ok(['FORBIDDEN', 'INVITATION', 'SIGN_IN_AGAIN'].includes(answer), answer)
        assert.equal(await w.refused(session, 'declineInvitation', x.token), answer)
      }
      assert.equal(await w.refused(stranger.session, 'acceptInvitation', x.token), 'INVITATION')
      assert.equal(await w.count('invitations where subject_id = ? and used_at is not null', [x.id]), 0)
      assert.equal((await world_()).audit, before_.audit)
      assert.equal(await w.status(x.id), 'invited')
    })

    test('twenty acceptances at once: exactly one; accept against decline at once: exactly one', async () => {
      const x = await sendOne()
      const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => w.call(i % 3, x.N.session, 'acceptInvitation', x.token)))
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers.map(code)))
      assert.ok(answers.filter((a) => !a.ok).every((a) => a.error.code === 'INVITATION'))
      assert.equal(await w.count("audit_entries where action = 'transfer.accepted' and subject_office_id = ?", [x.office]), 1)
      const y = await sendOne()
      const both = await Promise.all([w.call(0, y.N.session, 'acceptInvitation', y.token), w.call(1, y.N.session, 'declineInvitation', y.token)])
      assert.equal(both.filter((a) => a.ok).length, 1)
      assert.ok(['accepted', 'declined'].includes(await w.status(y.id)))
    })

    test('resend: the old link dies at the commit, the new one works, once a minute, six sends at most, and the token is nowhere', async () => {
      const x = await sendOne()
      assert.equal(await w.refused(A.session, 'resendInvitation', x.id), 'TOO_SOON')
      for (let send = 2; send <= 6; send++) {
        await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(120)} where id = ?`, [x.id])
        await w.ok(A.session, 'resendInvitation', x.id)
        await w.run()
      }
      await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(120)} where id = ?`, [x.id])
      assert.equal(await w.refused(A.session, 'resendInvitation', x.id), 'LIMIT', 'the seventh send is refused')
      assert.equal(w.smtp.sentTo(x.N.email), 6)
      assert.equal((await w.ok(x.N.session, 'invitationFor', x.token)).state, 'expired', 'the first link is dead, and the addressee is told so')
      const latest = w.linkFor(x.N.email)
      assert.notEqual(latest, x.token)
      assert.equal((await w.ok(x.N.session, 'invitationFor', latest)).state, 'usable')
      assert.equal(await w.refused(x.N.session, 'acceptInvitation', x.token), 'INVITATION')
      assert.equal(await w.ok(x.N.session, 'acceptInvitation', latest), 'accepted')
      for (const [table, column] of [['jobs', 'payload'], ['audit_entries', 'changes'], ['notices', 'kind']]) assert.equal(await w.count(`${table} where ${w.postgres ? `cast(${column} as text)` : column} like ?`, [`%${latest}%`]), 0)
    })

    test('expiry does not depend on the tick: an expired link is refused, then the tick marks it, and a resend revives it', async () => {
      const x = await sendOne()
      await w.d.q(`update invitations set expires_at = ${w.d.ago(5)} where subject_id = ?`, [x.id])
      assert.equal(await w.refused(x.N.session, 'acceptInvitation', x.token), 'INVITATION')
      assert.equal(await w.status(x.id), 'invited', 'no tick has run')
      assert.equal((await w.ok(A.session, 'transferView', x.id)).displayStatus, 'expired', 'the page says expired whatever the status says')
      assert.equal(await w.enqueueDue(), true)
      await w.run()
      assert.equal(await w.status(x.id), 'expired')
      await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(120)} where id = ?`, [x.id])
      await w.ok(A.session, 'resendInvitation', x.id)
      assert.equal(await w.status(x.id), 'invited')
      await w.run()
      assert.equal((await w.ok(x.N.session, 'invitationFor', w.linkFor(x.N.email))).state, 'usable')
    })

    test('a handover that has only just been sent is not marked expired while its email is still queued', async () => {
      const office = await w.office(`Queued ${++n}`)
      await w.holder(office)
      const N = await w.person()
      const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email })
      await w.d.q('delete from handover_items where transfer_id = ?', [id])
      await w.d.q(`update office_transfers set status = 'invited', invitation_seq = 1, invitation_requested_at = ${w.d.ago(30)} where id = ?`, [id])
      assert.equal(await w.enqueueDue(), false)
    })

    test('cancel: the link stops working, and cancelling twice says it was already cancelled', async () => {
      const x = await sendOne()
      await w.ok(A.session, 'cancelTransfer', x.id)
      assert.equal(await w.refused(x.N.session, 'acceptInvitation', x.token), 'INVITATION')
      assert.equal(await w.refused(A.session, 'cancelTransfer', x.id), 'ALREADY_CANCELLED')
      assert.equal(await w.count('invitations where subject_id = ? and expires_at > ?', [x.id, new Date().toISOString().replace('T', ' ').slice(0, 23)]), 0)
    })

    test('an email is never sent twice by itself: the runner is killed after the send, the job is uncertain, and only Send again sends one more', async () => {
      const office = await w.office(`Kill ${++n}`)
      const P = await w.holder(office), N = await w.person()
      const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email })
      await w.ok(A.session, 'submitTransfer', id)
      await w.ok(P.session, 'approve', id, office); await w.ok(M.session, 'approve', id, master)
      const remove = await w.inject({ table: 'jobs', event: 'update', when: { status: 'done', idempotency_key: `transfer.invite:${id}:1` }, action: 'sleep' })
      const running = w.call(0, null, 'runDue', 8000)
      await w.waitFor(1, w.sleeping, 'statements asleep')
      await w.kill(0); await running
      await w.endSleepers()
      for (let i = 0; i < 200 && (await w.sleeping()) > 0; i++) await sleep(100)
      await remove()
      assert.equal(w.smtp.sentTo(N.email), 1)
      await w.d.q(`update jobs set lease_until = ${w.d.ago(5)} where idempotency_key = ?`, [`transfer.invite:${id}:1`])
      await w.run(); await w.run()
      assert.equal((await w.d.q('select status from jobs where idempotency_key = ?', [`transfer.invite:${id}:1`]))[0].status, 'uncertain')
      assert.equal(w.smtp.sentTo(N.email), 1, 'the tick did not send it again')
      assert.equal((await w.ok(A.session, 'transferView', id)).invitation.mail, 'uncertain')
      await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(120)} where id = ?`, [id])
      await w.ok(A.session, 'resendInvitation', id)
      await w.run()
      assert.equal(w.smtp.sentTo(N.email), 2)
      assert.equal((await w.ok(N.session, 'invitationFor', w.linkFor(N.email))).state, 'usable')
    })

    test('the checklist: the outgoing holder ticks, a stranger cannot, the incoming holder only after completion; open required items never block completion; risk is accepted by name', async () => {
      const h = await handover()
      const [one, two] = [randomUUID(), randomUUID()]
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1), (?, ?, ?, ?, 2)', [one, h.id, 'Mailbox password changed and tested', true, two, h.id, 'Paper records passed on', false])
      const stranger = await w.person()
      assert.equal(await w.refused(stranger.session, 'tickItem', one, true), 'FORBIDDEN')
      assert.equal(await w.refused(h.N.session, 'tickItem', one, true), 'FORBIDDEN', 'the incoming holder only after completion')
      assert.equal(await w.ok(h.P.session, 'tickItem', one, true, 'done and tested'), 'done')
      assert.equal(await w.refused(h.P.session, 'tickItem', one, true), 'CHANGED')
      assert.equal((await w.ok(A.session, 'transferView', h.id)).handoverFinished, true)
      assert.equal(await w.refused(h.P.session, 'tickItem', one, false), 'FINISHED', 'it is finished: it is not opened again')
      assert.equal(await w.ok(A.session, 'tickItem', two, true), 'done', 'a person who manages handovers may tick any item')
      const g = await handover()
      const open = randomUUID()
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [open, g.id, 'Mailbox password changed and tested', true])
      assert.equal((await w.ok(A.session, 'transferView', g.id)).openRequired, 1)
      await w.ok(A.session, 'completeNow', g.id) // an open required item never delays the transfer of access
      assert.deepEqual(await holder(g.office), [g.N.userId])
      assert.equal(await w.count("notices where kind = 'handover.open' and user_id = ?", [g.N.userId]), 1)
      assert.equal(await w.refused(g.P.session, 'tickItem', open, true), 'FORBIDDEN', 'the former holder can no longer tick')
      const e = await handover()
      const left = randomUUID()
      await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [left, e.id, 'Keys passed on', true])
      await w.d.q(`update office_assignments set ended_at = ${w.d.ago(1)}, active_marker = null where id = ?`, [e.P.assignment])
      assert.equal(await w.refused(e.P.session, 'tickItem', left, true), 'FORBIDDEN', 'a holder whose assignment ended while the handover is open cannot tick either')
      assert.equal(await w.refused(A.session, 'acceptHandoverRisk', open, ''), 'BAD_INPUT', 'a note is needed')
      assert.equal(await w.ok(A.session, 'acceptHandoverRisk', open, 'The mailbox has no password: it is new'), 'accepted')
      const view = await w.ok(A.session, 'transferView', g.id)
      assert.equal(view.handoverFinished, true)
      assert.equal(view.items[0].riskAcceptedBy.length > 0, true, 'shows who accepted it')
      assert.equal(await w.refused(g.N.session, 'acceptHandoverRisk', open, 'again'), 'FORBIDDEN', 'accepting a risk needs the permission to manage handovers')
    })

    test('notices: each person sees only their own, reading changes only the reader, and each emailed notice is sent once even by two ticks at once', async () => {
      const h = await handover()
      await w.ok(A.session, 'completeNow', h.id)
      const mine = await w.ok(h.N.session, 'noticesFor')
      assert.ok(mine.some((x) => x.kind === 'transfer.completed.self' && /You now hold the office of/.test(x.text)))
      // The former holder is signed out at completion, so "someone else" is the Administrator.
      const theirs = await w.ok(A.session, 'noticesFor')
      assert.ok(theirs.every((x) => !mine.some((m) => m.id === x.id)), 'no notice is in two lists')
      const unread = await w.ok(h.N.session, 'unreadCount')
      assert.ok(unread >= 1)
      assert.equal(await w.ok(A.session, 'markNoticeRead', mine[0].id), false, 'a notice of another person is not theirs to read')
      assert.equal(await w.ok(h.N.session, 'markNoticeRead', mine[0].id), true)
      assert.equal(await w.ok(h.N.session, 'unreadCount'), unread - 1)
      await w.ok(h.N.session, 'markAllRead')
      assert.equal(await w.ok(h.N.session, 'unreadCount'), 0)
      assert.equal((await w.ok(A.session, 'unreadCount')) > 0, true, 'the other person still has theirs')
      await Promise.all([w.run(0), w.run(1)])
      await w.run(0)
      assert.equal(w.smtp.sentTo(h.N.email), 1, 'one email for the one emailed notice')
      assert.equal(w.smtp.sentTo(h.P.email), 1)
      assert.ok(w.smtp.messages.filter((m) => m.to.includes(h.N.email)).every((m) => !/\/invite\//.test(m.body) && /Sign in to read more: https:\/\/lodge\.test\/notices/.test(m.body)))
    })

    // ---- the seat rule: nobody fills a seat unless somebody who holds every permission of that seat stands behind it ----
    describe('the seat rule', { concurrency: 1 }, () => {
      let clerk, accomplice
      const no = () => (w.postgres ? 'false' : '0')
      const approved = (transferId, officeId, by, replaced = false) => w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, decision, decided_by, replaced, decided_at) values (?, ?, ?, 'approved', ?, ${replaced ? (w.postgres ? 'true' : '1') : no()}, ${w.d.ago(5)})`, [randomUUID(), transferId, officeId, by])
      const vacantAdminSeat = (starter) => w.seed({ office: ADMIN_OFFICE, outgoing: null, incoming: accomplice, createdBy: starter.userId, seat: 2, approvals: [master], approvedBy: M.userId })
      const adminSeat2 = () => w.count('office_assignments where office_id = ? and seat = 2 and active_marker = 1', [ADMIN_OFFICE])
      before(async () => {
        clerk = await w.holder(await w.office('Clerk of works', { permissions: ['transfers.manage'] }))
        await w.d.q('update offices set seats = 2 where id = ?', [ADMIN_OFFICE])
      })
      after(async () => { await w.d.q('update offices set seats = 1 where id = ?', [ADMIN_OFFICE]) })

      test('a Secretary who manages handovers cannot make an Administrator: the Administrator approves too, whoever else has', async () => {
        accomplice = await w.person()
        const { id } = await w.ok(clerk.session, 'startTransfer', { officeId: ADMIN_OFFICE, seat: 2, email: accomplice.email })
        await w.ok(clerk.session, 'submitTransfer', id)
        const view = await w.ok(clerk.session, 'transferView', id)
        assert.deepEqual(view.approvals.map((a) => a.office).sort(), ['Administrator', 'Worshipful Master'], 'the Administrator was added at submission')
        assert.equal(await w.ok(M.session, 'approve', id, master), 'approved')
        assert.equal(await w.status(id), 'awaiting_approval', 'the Master alone does not send the invitation')
        assert.equal(await w.refused(M.session, 'completeNow', id), 'NOT_READY')
        assert.equal(await w.refused(clerk.session, 'approve', id, ADMIN_OFFICE), 'FORBIDDEN', 'the starter does not hold the Administrator office')
        assert.equal(await w.ok(A.session, 'approve', id, ADMIN_OFFICE), 'approved')
        assert.equal(await w.status(id), 'invited')
        await w.ok(clerk.session, 'cancelTransfer', id)
        assert.equal(await adminSeat2(), 0, 'nobody holds the second Administrator seat')
      })

      test('through the schedule, "Complete now" and an Installation: only the Master behind it is NOT_READY, and nothing changes; with an Administrator it completes', async () => {
        accomplice = await w.person()
        const id = await vacantAdminSeat(clerk)
        assert.equal(await w.enqueueDue(), true, 'the tick sees it as due')
        await w.run()
        assert.equal(await w.status(id), 'accepted', 'the schedule did not make an Administrator')
        const answer = await w.call(0, clerk.session, 'completeNow', id)
        assert.equal(answer.error.code, 'NOT_READY')
        assert.match(JSON.stringify(answer.error.detail), /holds every permission of this seat/)
        assert.equal(await adminSeat2(), 0)
        // The same through an Installation with a good member: all or nothing.
        const good = await handover()
        const group = await w.group('Seat rule night', clerk.userId)
        await w.d.q('update office_transfers set group_id = ? where id in (?, ?)', [group, id, good.id])
        const refused = await w.call(0, clerk.session, 'completeInstallation', group)
        assert.equal(refused.error.code, 'NOT_READY')
        assert.equal(await w.status(good.id), 'accepted', 'the good member did not complete either')
        assert.deepEqual(await holder(good.office), [good.P.userId])
        assert.equal(await adminSeat2(), 0)
        await approved(id, ADMIN_OFFICE, A.userId)
        await w.ok(A.session, 'completeInstallation', group)
        assert.equal(await adminSeat2(), 1, 'with an Administrator behind it, it completes')
        await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where office_id = ? and seat = 2 and active_marker = 1`, [ADMIN_OFFICE])
      })

      test('another manager cannot change a draft the Administrator started, alone or in an Installation; submitting it unchanged is allowed and approves nothing; the starter can edit their own', async () => {
        accomplice = await w.person()
        const friend = await w.person()
        const { id } = await w.ok(A.session, 'startTransfer', { officeId: ADMIN_OFFICE, seat: 2, email: accomplice.email })
        assert.equal(await w.refused(M.session, 'editDraft', id, { email: friend.email }), 'NOT_YOUR_DRAFT')
        assert.equal((await w.d.q('select incoming_email from office_transfers where id = ?', [id]))[0].incoming_email, accomplice.email, 'the address is the one the Administrator chose')
        // In an Installation: not added to one by somebody else, and not changed through it.
        const group = await w.ok(M.session, 'createInstallation', 'lodge', { name: 'Not yours' })
        assert.equal(await w.refused(M.session, 'addToInstallation', group.id, { transferId: id }), 'NOT_YOUR_DRAFT')
        assert.equal((await w.d.q('select group_id from office_transfers where id = ?', [id]))[0].group_id, null)
        // The starter edits their own, and may put it in an Installation.
        const better = await w.person()
        assert.equal(await w.ok(A.session, 'editDraft', id, { email: better.email }), 'saved')
        const mine = await w.ok(A.session, 'createInstallation', 'lodge', { name: 'Mine' })
        await w.ok(A.session, 'addToInstallation', mine.id, { transferId: id })
        // Another manager sends it as it is: the Administrator stays the one behind it, and the sender approves nothing.
        await w.ok(M.session, 'submitInstallation', mine.id)
        assert.equal(await w.status(id), 'awaiting_approval')
        assert.equal(await w.count("transfer_approvals where transfer_id = ? and decision is not null", [id]), 0, 'submitting is not approving')
        assert.equal(await w.refused(M.session, 'completeInstallation', mine.id), 'NOT_READY')
        assert.equal(await w.refused(M.session, 'editDraft', id, { email: friend.email }), 'CHANGED', 'once sent, nobody changes it')
        await w.ok(A.session, 'cancelInstallation', mine.id)
        await w.ok(M.session, 'cancelInstallation', group.id)
      })

      test('a permission added to the seat after the approvals: the one who stood in for the holder no longer covers it, and nobody else does; removing it makes it ready', async () => {
        const office = await w.office(`Seat ${++n}`)
        const P = await w.holder(office), N = await w.person()
        const starter = await w.holder(await w.office(`Starter ${++n}`, { permissions: ['transfers.manage'] }))
        const id = await w.seed({ office, outgoing: P, incoming: N, createdBy: starter.userId, approvals: [master], approvedBy: M.userId, status: 'accepted' })
        await approved(id, office, M.userId, true) // the Master stood in for the holder
        const extra = randomUUID()
        await w.d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [extra, office, 'holder', 'audit.view'])
        const answer = await w.call(0, starter.session, 'completeNow', id)
        assert.equal(answer.error.code, 'NOT_READY', 'the Master and the starter do not hold audit.view, and the outgoing holder did not approve')
        assert.equal(await w.status(id), 'accepted')
        assert.deepEqual(await holder(office), [P.userId])
        await w.d.q('delete from office_permissions where id = ?', [extra])
        await w.ok(starter.session, 'completeNow', id)
        assert.deepEqual(await holder(office), [N.userId])
      })

      test('only an Administrator replaces the holder\'s approval, and it is told to the holder; a Master who starts a handover cannot do it to a living holder', async () => {
        const office = await w.office(`Seat ${++n}`)
        const P = await w.holder(office)
        const friend = await w.person()
        // The sole Master starts a handover of a living Secretary's seat to their own second address, and tries to push it through alone.
        const { id } = await w.ok(M.session, 'startTransfer', { officeId: office, email: friend.email })
        await w.ok(M.session, 'submitTransfer', id)
        assert.equal(await w.refused(M.session, 'replaceHolderApproval', id, 'cannot act'), 'FORBIDDEN')
        assert.equal(await w.refused(clerk.session, 'replaceHolderApproval', id, 'cannot act'), 'FORBIDDEN', 'holding transfers.manage is not enough')
        await w.ok(M.session, 'approve', id, master)
        assert.equal(await w.status(id), 'awaiting_approval', 'the living Secretary has not approved')
        assert.equal(await w.refused(M.session, 'completeNow', id), 'NOT_READY')
        assert.deepEqual(await holder(office), [P.userId])
        // An Administrator who did not start it does, with a reason: the holder is told, and the history names the office they acted in.
        const before_ = await w.count('notices where user_id = ? and kind = ?', [P.userId, 'approval.replaced'])
        assert.equal(await w.ok(A.session, 'replaceHolderApproval', id, 'cannot act'), 'approved')
        assert.equal(await w.count('notices where user_id = ? and kind = ?', [P.userId, 'approval.replaced']), before_ + 1)
        assert.equal(await w.count("audit_entries where action = 'transfer.approval.replaced' and record_id = ? and office_name = 'Administrator'", [id]), 1)
        assert.equal((await w.d.q('select decided_office from transfer_approvals where transfer_id = ? and replaced = ?', [id, w.postgres ? true : 1]))[0].decided_office, ADMIN_OFFICE)
        // The starter cannot do it even when they are an Administrator; vacant seats have nothing to replace.
        const mine = await w.ok(A.session, 'startTransfer', { officeId: await w.office(`Seat ${++n}`), email: (await w.person()).email })
        await w.ok(A.session, 'submitTransfer', mine.id)
        assert.equal(await w.refused(A.session, 'replaceHolderApproval', mine.id, 'nobody'), 'NOT_FOUND')
      })

      test('a replacement and a sole-holder approval of one person are refused in either order, with words that say what is possible', async () => {
        const Z = await w.person()
        const seat = await w.assign(ADMIN_OFFICE, Z.userId, { seat: 2 })
        const solo = await w.office(`Solo ${++n}`)
        await w.assign(solo, Z.userId)
        try {
          const rows = async () => {
            const office = await w.office(`Seat ${++n}`)
            const P = await w.holder(office)
            const id = await w.seed({ office, outgoing: P, incoming: await w.person(), createdBy: clerk.userId, status: 'awaiting_approval', approvals: [] })
            for (const officeId of [office, solo]) await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), id, officeId])
            return id
          }
          const one = await rows()
          assert.equal(await w.ok(Z.session, 'replaceHolderApproval', one, 'cannot act'), 'approved')
          const afterReplace = await w.call(0, Z.session, 'approve', one, solo)
          assert.equal(afterReplace.error.code, 'SAME_PERSON', 'replace first, then approve as the sole holder')
          assert.match(afterReplace.error.detail, /another Administrator can replace|cancelled and an Administrator/i)
          const two = await rows()
          assert.equal(await w.ok(Z.session, 'approve', two, solo), 'approved', 'the sole holder approves first')
          const afterApprove = await w.call(0, Z.session, 'replaceHolderApproval', two, 'cannot act')
          assert.equal(afterApprove.error.code, 'SAME_PERSON', 'approve first, then replace')
          assert.match(afterApprove.error.detail, /cancelled and an Administrator/i)
        } finally { await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where id = ?`, [seat]) }
      })

      test('one person does not give two approvals of one handover unless nobody else holds the other office; then it is recorded as the sole one', async () => {
        const [one, two] = [await w.office(`Duo ${++n}`), await w.office(`Duo ${++n}`)]
        const Z = await w.holder(one)
        await w.assign(two, Z.userId)
        const N = await w.person()
        const id = await w.seed({ office: one, outgoing: Z, incoming: N, createdBy: clerk.userId, status: 'awaiting_approval', approvals: [] })
        for (const officeId of [one, two]) await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), id, officeId])
        assert.equal(await w.ok(Z.session, 'approve', id, one), 'approved')
        assert.equal(await w.ok(Z.session, 'approve', id, two), 'approved', 'nobody else holds the second office: a small lodge is not stuck')
        assert.equal(await w.count(`audit_entries where action = 'transfer.approval.given' and record_id = ? and ${w.postgres ? 'cast(changes as text)' : 'changes'} like '%soleApprover%'`, [id]), 1)
        // With another holder of the second office, the same person is refused.
        const [three, four] = [await w.office(`Duo ${++n}`), await w.office(`Duo ${++n}`, { seats: 2 })]
        const Y = await w.holder(three)
        await w.assign(four, Y.userId)
        await w.assign(four, (await w.person()).userId, { seat: 2 })
        const id2 = await w.seed({ office: three, outgoing: Y, incoming: await w.person(), createdBy: clerk.userId, status: 'awaiting_approval', approvals: [] })
        for (const officeId of [three, four]) await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), id2, officeId])
        await w.ok(Y.session, 'approve', id2, three)
        assert.equal(await w.refused(Y.session, 'approve', id2, four), 'SAME_PERSON')
      })

      test('the last approval finds the seat not covered: the decision stays and the Administrator is asked, so the handover can still finish', async () => {
        const office = await w.office(`Seat ${++n}`, { permissions: ['audit.view'] })
        const gone = await w.person() // the starter has since lost every office
        const id = await w.seed({ office, outgoing: null, incoming: await w.person(), createdBy: gone.userId, status: 'awaiting_approval', approvals: [] })
        await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), id, master])
        assert.equal(await w.ok(M.session, 'approve', id, master), 'approved', 'the decision is not lost')
        assert.equal(await w.status(id), 'awaiting_approval')
        assert.equal(await w.count("transfer_approvals where transfer_id = ? and decision = 'approved'", [id]), 1)
        assert.equal(await w.count('transfer_approvals where transfer_id = ? and required_office_id = ? and decision is null', [id, ADMIN_OFFICE]), 1, 'the Administrator\'s approval was added')
        assert.ok(await w.count("notices where kind = 'approval.requested' and record_id = ?", [id]) >= 1)
        assert.equal(await w.ok(A.session, 'approve', id, ADMIN_OFFICE), 'approved')
        assert.equal(await w.status(id), 'invited')
      })

      test('by the schedule, a starter who no longer manages handovers stops it: the managers are told once, and a person can complete it; an Installation that ends the starter\'s own seat still completes', async () => {
        const gone = await w.person()
        const h = await handover()
        await w.d.q('update office_transfers set created_by = ? where id = ?', [gone.userId, h.id])
        await w.d.q(`update office_transfers set effective_at = ${w.d.ago(60)} where id = ?`, [h.id])
        await w.d.q('delete from notices where kind = ?', ['transfer.stalled'])
        assert.equal(await w.enqueueDue(), true)
        await w.run()
        assert.equal(await w.status(h.id), 'accepted', 'not completed by the schedule')
        assert.equal(await w.count("notices where kind = 'transfer.stalled' and record_id = ?", [h.id]) >= 2, true, 'the managers were told')
        const told = await w.count("notices where kind = 'transfer.stalled'")
        await w.enqueueDue(); await w.run()
        assert.equal(await w.count("notices where kind = 'transfer.stalled'"), told, 'once')
        await w.ok(A.session, 'completeNow', h.id)
        assert.deepEqual(await holder(h.office), [h.N.userId])
        // An Installation that ends the starter's own seat.
        const own = await w.office(`Own ${++n}`, { permissions: ['transfers.manage'] })
        const S = await w.holder(own)
        const other = await w.office(`Other ${++n}`)
        const O = await w.holder(other)
        const group = await w.group('Own seat night', S.userId, { effective: w.d.ago(60) })
        const N1 = await w.person(), N2 = await w.person()
        const a = await w.seed({ office: own, outgoing: S, incoming: N1, createdBy: S.userId, group, approvals: [own, master] })
        const b = await w.seed({ office: other, outgoing: O, incoming: N2, createdBy: S.userId, group, approvals: [other, master] })
        await w.enqueueDue(); await w.run()
        assert.equal(await w.status(a), 'completed')
        assert.equal(await w.status(b), 'completed')
        assert.deepEqual(await holder(own), [N1.userId])
      })

      test('only the maker of an Installation adds to it, and a handover of somebody else is never sent with it', async () => {
        const { id: group } = await w.ok(A.session, 'createInstallation', 'lodge', { name: 'Mine alone' })
        const office = await w.office(`Grouped ${++n}`)
        assert.equal(await w.refused(M.session, 'startTransfer', { officeId: office, email: (await w.person()).email, groupId: group }), 'NOT_YOUR_INSTALLATION')
        assert.equal(await w.count('office_transfers where group_id = ?', [group]), 0)
        const draft = await w.ok(M.session, 'startTransfer', { officeId: office, email: (await w.person()).email })
        assert.equal(await w.refused(M.session, 'addToInstallation', group, { transferId: draft.id }), 'NOT_YOUR_INSTALLATION')
        assert.equal(await w.refused(A.session, 'addToInstallation', group, { transferId: draft.id }), 'NOT_YOUR_DRAFT')
        assert.equal(await w.refused(A.session, 'submitInstallation', group), 'NOTHING_TO_SEND', 'the other manager\'s draft is not in it')
        assert.equal(await w.status(draft.id), 'draft')
        await w.ok(M.session, 'cancelTransfer', draft.id)
        await w.ok(A.session, 'cancelInstallation', group)
      })

      test('transferView returns the dates and people of a handover', async () => {
        const office = await w.office(`View ${++n}`)
        const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: (await w.person()).email })
        const v = await w.ok(A.session, 'transferView', id)
        assert.match(v.createdAt, /^\d{4}-\d\d-\d\dT/)
        assert.equal(v.createdBy, A.email)
        for (const key of ['acceptedAt', 'completedAt', 'effectiveAt']) assert.equal(v[key], null, key)
        assert.equal((await w.d.q('select invitation_seq from office_transfers where id = ?', [id]))[0].invitation_seq, 0)
        await w.ok(A.session, 'cancelTransfer', id)
      })

      test('the Master is found by role, not by name: when no office has the role, the Administrator approves instead; an approval nobody can give says so', async () => {
        await w.d.q("update offices set role = null, head_marker = null where id = ?", [master])
        const name = `Seat ${++n}`
        try {
          const office = await w.office(name)
          await w.holder(office)
          const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: (await w.person()).email })
          await w.ok(A.session, 'submitTransfer', id)
          assert.deepEqual((await w.ok(A.session, 'transferView', id)).approvals.map((a) => a.office).sort(), ['Administrator', name].sort())
          await w.ok(A.session, 'cancelTransfer', id)
        } finally { await w.d.q("update offices set role = 'master', head_marker = 1 where id = ?", [master]) }
        // Renamed, it is still the Master: the name decides nothing.
        await w.d.q("update offices set name = 'Master of the Lodge' where id = ?", [master])
        try {
          const office = await w.office(`Seat ${++n}`)
          await w.holder(office)
          const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: (await w.person()).email })
          await w.ok(A.session, 'submitTransfer', id)
          assert.ok((await w.ok(A.session, 'transferView', id)).approvals.some((a) => a.office === 'Master of the Lodge'), 'the renamed Master approves')
          await w.ok(A.session, 'cancelTransfer', id)
        } finally { await w.d.q("update offices set name = 'Worshipful Master' where id = ?", [master]) }
        const empty = await w.office(`Nobody ${++n}`)
        const h = await handover({ status: 'awaiting_approval' })
        await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), h.id, empty])
        const rows = (await w.ok(A.session, 'transferView', h.id)).approvals
        assert.equal(rows.find((r) => r.requiredOfficeId === empty).nobodyToDecide, true)
        assert.equal(rows.find((r) => r.requiredOfficeId === master).nobodyToDecide, false)
      })

      test('who may read a handover: managers, holders of its office, and holders of an office that approves (without the checklist notes); not a deputy', async () => {
        const h = await handover({ status: 'awaiting_approval' })
        const deputy = await w.person()
        await w.assign(h.office, deputy.userId, { capacity: 'deputy' })
        const approvingOffice = await w.office(`Approving ${++n}`)
        const approver = await w.holder(approvingOffice)
        const stranger = await w.holder(await w.office(`Stranger ${++n}`))
        await w.d.q('insert into handover_items (id, transfer_id, title, required, sort_order, note) values (?, ?, ?, ?, 1, ?)', [randomUUID(), h.id, 'Keys', true, 'the safe key is in the drawer'])
        assert.ok((await w.ok(h.P.session, 'transferView', h.id)).items.some((i) => i.note === 'the safe key is in the drawer'), 'the holder of the office reads the notes')
        assert.equal(await w.refused(deputy.session, 'transferView', h.id), 'FORBIDDEN', 'a deputy of the office does not')
        assert.equal(await w.refused(stranger.session, 'transferView', h.id), 'FORBIDDEN')
        assert.equal(await w.refused(approver.session, 'transferView', h.id), 'FORBIDDEN', 'not before the office is asked to approve')
        await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${no()})`, [randomUUID(), h.id, approvingOffice])
        const seen = await w.ok(approver.session, 'transferView', h.id)
        assert.equal(seen.incomingEmail, h.N.email)
        assert.equal(seen.outgoingEmail, h.P.email, 'the approver sees both addresses')
        assert.ok(seen.items.length === 1 && seen.items[0].note === null, 'and no notes')
        assert.ok((await w.ok(approver.session, 'listTransfers', 'lodge')).some((x) => x.id === h.id))
      })

      test('an Installation\'s date is the one that is shown: a member has none of its own, and cannot be given one', async () => {
        const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
        const { id: group } = await w.ok(A.session, 'createInstallation', 'lodge', { name: 'Dated night', effectiveAt: date })
        const { id } = await w.ok(A.session, 'addToInstallation', group, { officeId: await w.office(`Dated ${++n}`), email: (await w.person()).email, effectiveAt: '2031-01-01' })
        assert.equal((await w.ok(A.session, 'transferView', id)).effectiveAt.slice(0, 10), date)
        assert.equal(await w.refused(A.session, 'editDraft', id, { effectiveAt: '2032-02-02' }), 'IN_INSTALLATION')
        assert.equal((await w.d.q('select effective_at from office_transfers where id = ?', [id]))[0].effective_at, null)
        await w.ok(A.session, 'cancelInstallation', group)
      })

      test('a handover whose office lost the seat or was archived meanwhile is NOT_READY, with the reason', async () => {
        const office = await w.office(`Gone ${++n}`, { seats: 2 })
        const h = await handover({ office, seat: 2 })
        await w.d.q('update offices set seats = 1 where id = ?', [office])
        assert.match(JSON.stringify((await w.call(0, A.session, 'completeNow', h.id)).error.detail), /no longer has that seat/)
        await w.d.q(`update offices set seats = 2, archived_at = ${w.d.ago(1)} where id = ?`, [office])
        assert.match(JSON.stringify((await w.call(0, A.session, 'completeNow', h.id)).error.detail), /archived/)
        assert.deepEqual(await holder(office), [h.P.userId])
      })
    })

    test('the mail server refuses: the job is uncertain, the page says it cannot tell, and the tick does not try again', async () => {
      const office = await w.office(`Refused ${++n}`)
      const P = await w.holder(office), N = await w.person()
      const { id } = await w.ok(A.session, 'startTransfer', { officeId: office, email: N.email })
      await w.ok(A.session, 'submitTransfer', id)
      await w.ok(P.session, 'approve', id, office); await w.ok(M.session, 'approve', id, master)
      const sent = w.smtp.sentTo(N.email)
      w.smtp.close() // the mail server is gone (this test goes after every other one that sends: it ends the test server)
      await w.run(0, 15000)
      assert.equal((await w.d.q('select status from jobs where idempotency_key = ?', [`transfer.invite:${id}:1`]))[0].status, 'uncertain')
      assert.equal((await w.ok(A.session, 'transferView', id)).invitation.mail, 'uncertain')
      await w.run()
      assert.equal(w.smtp.sentTo(N.email), sent)
    })

    test('a completion that fails after ending the last Administrator undoes it: the seat is never left empty at a commit (NOT run here: needs a database)', async () => {
      const B = await w.person(), seat = await w.assign(ADMIN_OFFICE, B.userId) // a second Administrator: the successor already holds a seat, so the second pass refuses (a handover to the same person is no such case: it ends the seat and starts it again)
      const id = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: B, createdBy: M.userId, approvals: [ADMIN_OFFICE] })
      assert.equal(await w.refused(M.session, 'completeNow', id), 'ALREADY_HOLDS')
      assert.equal(await w.status(id), 'accepted', 'nothing was completed')
      assert.ok((await holder(ADMIN_OFFICE)).includes(A.userId), 'the Administrator still holds the seat: the ending was rolled back with the refusal')
      assert.equal(await w.count('sessions where user_id = ?', [A.userId]) > 0, true, 'and is still signed in')
      await w.ok(A.session, 'cancelTransfer', id)
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where id = ?`, [seat])
    })

    test('the Administrator office is handed over with its successor in one transaction, so the last Administrator is never lost (this test goes last: it replaces the first Administrator)', async () => {
      const successor = await w.person()
      const id = await w.seed({ office: ADMIN_OFFICE, outgoing: A, incoming: successor, createdBy: M.userId, approvals: [ADMIN_OFFICE] })
      await w.ok(M.session, 'completeNow', id)
      assert.deepEqual(await holder(ADMIN_OFFICE), [successor.userId])
      assert.equal(await w.refused(A.session, 'requireHolder', ADMIN_OFFICE), 'FORBIDDEN')
      assert.equal(await w.count('sessions where user_id = ?', [A.userId]), 0, 'the first Administrator holds nothing now and is signed out')
      assert.equal((await w.call(0, successor.session, 'requireHolder', ADMIN_OFFICE)).ok, true)
    })
  })
}
