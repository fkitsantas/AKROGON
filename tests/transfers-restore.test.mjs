// A restore while handovers are in progress (issue 73; specification section 8): every handover that is open when the data is loaded is paused (held_at),
// every unused invitation expires but keeps its row, the jobs that were queued or running become uncertain, every session is gone, and what was done after
// the backup is gone with it. Needs TEST_DATABASES (see tests/database.test.mjs). No release is needed: the restore engine and the services run from the source.
// NOT YET RUN on any server when it was written: read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { sha256, world } from './support/transfers.mjs'

const root = path.resolve(import.meta.dirname, '..')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('handover restore tests', { skip: 'TEST_DATABASES is not set' }, () => {})

// One command of the restore worker (tests/support/restore-worker.mjs), run to its end.
async function command(shared, body) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify(body)], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  const code = await new Promise((resolve) => child.once('exit', resolve))
  const result = out.match(/^RESULT (.*)$/m)
  assert.equal(code, 0, `${out}${err}`)
  return result && JSON.parse(result[1])
}

for (const server of databases) {
  describe(`handovers and a restore on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let w
    before(async () => { w = await world(server) })
    after(async () => { await w?.close() })

    test('open handovers are paused, links expire but stay, jobs are uncertain, sessions are gone, and what happened after the backup is lost', async () => {
      const A = await w.administrator()
      const master = await w.office('Worshipful Master', { permissions: ['transfers.manage'], role: 'master' })
      await w.holder(master)
      const make = async (status, name) => {
        const office = await w.office(name)
        const P = await w.holder(office), N = await w.person()
        const id = await w.seed({ office, outgoing: P, incoming: N, createdBy: A.userId, status, approvals: status === 'accepted' ? [office, master] : [] })
        return { id, office, P, N }
      }
      const draft = await make('draft', 'Draft Office'), awaiting = await make('awaiting_approval', 'Awaiting Office'), invited = await make('invited', 'Invited Office'), accepted = await make('accepted', 'Accepted Office'), done = await make('completed', 'Done Office')
      await w.d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, replaced) values (?, ?, ?, ${w.postgres ? 'false' : '0'})`, [randomUUID(), awaiting.id, awaiting.office])
      const token = 'c'.repeat(64)
      await w.d.q(`insert into invitations (id, token_hash, email, purpose, subject_id, expires_at, created_by, created_at) values (?, ?, ?, 'office_transfer', ?, ${w.d.ago(-86400)}, ?, ${w.d.ago(60)})`, [randomUUID(), sha256(token), invited.N.email, invited.id, A.userId])
      await w.d.q(`insert into jobs (id, kind, payload, idempotency_key, status, run_at, attempts, created_at) values (?, 'notice.email', '{}', ?, 'queued', ${w.d.ago(0)}, 0, ${w.d.ago(0)})`, [randomUUID(), `notice.email:${randomUUID()}`])

      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      const invitationsAtBackup = await w.count('invitations')

      // After the backup: the accepted handover completes, the draft is cancelled, a new one is started.
      await w.ok(A.session, 'completeNow', accepted.id)
      await w.ok(A.session, 'cancelTransfer', draft.id)
      const after_ = await w.ok(A.session, 'startTransfer', { officeId: (await w.office('Later Office')), email: w.email() })
      assert.equal(await w.status(accepted.id), 'completed')

      await command(w.shared, { action: 'restore', file })

      // The data is the world of the backup, and every open handover is held.
      assert.equal(await w.count('sessions'), 0, 'every sign-in ended')
      assert.equal(await w.count('office_transfers where id = ?', [after_.id]), 0, 'what was started after the backup does not exist')
      assert.equal(await w.status(draft.id), 'draft', 'the cancellation was lost')
      assert.equal(await w.status(accepted.id), 'accepted', 'the completion was lost, with its acceptance kept')
      assert.deepEqual((await w.d.q('select user_id from office_assignments where office_id = ? and active_marker = 1', [accepted.office])).map((r) => r.user_id), [accepted.P.userId], 'the earlier holder holds again')
      for (const t of [draft, awaiting, invited, accepted]) assert.ok((await w.d.q('select held_at from office_transfers where id = ?', [t.id]))[0].held_at, `${t.id} is held`)
      assert.equal((await w.d.q('select held_at from office_transfers where id = ?', [done.id]))[0].held_at, null, 'a closed handover is not touched')
      assert.equal(await w.count('invitations'), invitationsAtBackup, 'the rows stay')
      assert.equal(await w.count(`invitations where expires_at > ${w.postgres ? 'now()' : 'utc_timestamp(3)'} and used_at is null`), 0, 'every link expired')
      assert.equal(await w.count("jobs where status = 'uncertain' and error = 'RESTORED'") >= 1, true)
      assert.equal(await w.count("jobs where status in ('queued', 'running')"), 0)

      // Held handovers do not move.
      const A2 = { ...A, session: await w.session(A.userId) }
      assert.equal(await w.refused(A2.session, 'completeNow', accepted.id), 'NOT_READY')
      assert.equal(await w.refused(A2.session, 'submitTransfer', draft.id), 'CHANGED')
      assert.equal(await w.refused(A2.session, 'resendInvitation', invited.id), 'HELD')
      assert.equal(await w.refused(await w.session(awaiting.P.userId), 'approve', awaiting.id, awaiting.office), 'CHANGED')
      assert.equal(await w.refused(await w.session(invited.N.userId), 'acceptInvitation', token), 'INVITATION')
      assert.equal(await w.enqueueDue(), false, 'the tick finds nothing to do for a held handover')

      // Continue, then send again: a new link works; the approvers are asked again; cancel works on a held handover.
      const asked = await w.count("notices where kind = 'approval.requested'")
      await w.ok(A2.session, 'continueHeld', awaiting.id)
      assert.equal(await w.count("notices where kind = 'approval.requested'"), asked + 1, 'whoever still has to approve is asked again')
      assert.equal(await w.refused(A2.session, 'continueHeld', awaiting.id), 'CHANGED')
      await w.ok(A2.session, 'continueHeld', invited.id)
      await w.d.q(`update office_transfers set invitation_requested_at = ${w.d.ago(120)} where id = ?`, [invited.id])
      await w.ok(A2.session, 'resendInvitation', invited.id)
      await w.run()
      const fresh = w.linkFor(invited.N.email)
      assert.ok(fresh && fresh !== token)
      assert.equal(await w.ok(await w.session(invited.N.userId), 'acceptInvitation', fresh), 'accepted')
      await w.ok(A2.session, 'cancelTransfer', accepted.id) // still held: cancelling is allowed
      assert.equal(await w.status(accepted.id), 'cancelled')
      assert.equal(await w.refused(await w.session(accepted.P.userId), 'requireHolder', accepted.office), 'OK', 'the earlier holder keeps the office')
    })
    test('a completion in flight when a restore begins: it commits or fails whole, and the data is the backup\'s with the handover held', async () => {
      const A = await w.holder(await w.office('In Flight Manager', { permissions: ['transfers.manage'] }))
      const office = await w.office('In Flight Office')
      const P = await w.holder(office), N = await w.person()
      const id = await w.seed({ office, outgoing: P, incoming: N, createdBy: A.userId, approvals: [office] })
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      // The restore stops just before its drop; the completion then sleeps inside its transaction (a trigger), so it is open when the drop is tried.
      const go = path.join(w.shared, 'go-in-flight')
      const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify({ action: 'restore', file, pauseAt: 'dropping', go })], { env: { PATH: process.env.PATH, AKROGON_SHARED: w.shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
      let out = ''
      child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d))
      const ended = new Promise((resolve) => child.once('exit', resolve))
      for (let i = 0; i < 200 && !/"phase":"dropping"/.test(out); i++) await new Promise((r) => setTimeout(r, 100))
      assert.match(out, /"phase":"dropping"/, 'the restore is waiting before its drop')
      await w.inject({ table: 'office_assignments', event: 'update', action: 'sleep' })
      const completion = w.call(0, A.session, 'completeNow', id)
      await w.waitFor(1, w.sleeping, 'statements asleep')
      writeFileSync(go, '')
      const answer = await completion
      // Either answer is safe: it committed before the drop got the tables (and the restore then replaced it), or the drop came first and it failed with a database error and wrote nothing.
      assert.ok(answer.ok || /ER_NO_SUCH_TABLE|42P01|relation|doesn't exist|BUSY|CHANGED/.test(JSON.stringify(answer.error)), `the completion ended cleanly: ${JSON.stringify(answer.error)}`)
      assert.equal(await ended, 0, out)
      assert.match(out, /^RESULT /m)
      assert.equal(await w.status(id), 'accepted', 'the data is the backup\'s again')
      assert.deepEqual((await w.d.q('select user_id from office_assignments where office_id = ? and active_marker = 1', [office])).map((r) => r.user_id), [P.userId])
      assert.ok((await w.d.q('select held_at from office_transfers where id = ?', [id]))[0].held_at, 'and it is held')
    })
  })
}
