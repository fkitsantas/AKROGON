// The handover engine without a database: the pure rules (policy, words, checklist template), that every module loads the way the tests and Node 22 load
// them (a type imported without `type` fails at load), that every public function refuses a signed-out person, and a scan of the source for the rules that are
// easy to break by a later edit. The database tests are in transfers-database.test.mjs and transfers-restore.test.mjs.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { secret, tickSecret } from './support/app.mjs'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(root, 'src', file), 'utf8')
const strip = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const ADMIN = 'a3d1c0de-0000-4000-8000-000000000001'

test('the policy, the readiness of a handover, the input checks, the words and the checklist template', () => {
  const flags = ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs')]
  const done = spawnSync(process.execPath, [...flags, path.join(root, 'tests/support/transfers-units-worker.mjs')], { encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  const r = JSON.parse(done.stdout.match(/^RESULT (.*)$/m)[1])
  assert.deepEqual(r.policyWithMaster, [{ kind: 'holder', officeId: 'S' }, { kind: 'office', officeId: 'M' }])
  assert.deepEqual(r.policyWithoutMaster, [{ kind: 'holder', officeId: 'S' }, { kind: 'office', officeId: ADMIN }], 'no Master with a holder: the Administrator approves')
  assert.deepEqual(r.policyOfMaster, [{ kind: 'holder', officeId: 'M' }], 'the Master office handed over: one row, because the key is one row per office')
  assert.deepEqual(r.policyVacant, [{ kind: 'office', officeId: 'M' }], 'a vacant office has no holder to approve')
  assert.deepEqual(r.policyAdminVacantNoMaster, [{ kind: 'office', officeId: ADMIN }], 'a vacant seat of the approving office itself is approved by a holder of that office, never by nobody')
  assert.deepEqual(r.firstStep, ['awaiting_approval', 'invited', 'invited', 'invited'])
  assert.equal(r.open, true)
  assert.equal(r.ready, null)
  assert.deepEqual(r.arranged, [null, true, true, null, true], 'arranged: ready with no person, no approval; held or before its date it is not; an accepted one still needs its person')
  assert.deepEqual(r.notAccepted, [true, true, true, true, true, true])
  assert.equal(r.held && r.noIncoming && r.pending, true)
  assert.deepEqual(r.future, [true, null, null], 'the date holds only the schedule back; Complete now ignores it')
  assert.deepEqual(r.uuid, ['NOT_FOUND', 'NOT_FOUND', null])
  assert.deepEqual(r.text, ['BAD_INPUT', 'BAD_INPUT', 'BAD_INPUT', 'BAD_INPUT', 'hello', null, 'BAD_INPUT'])
  assert.deepEqual(r.when, ['2027-03-12T00:00:00.000Z', null, 'BAD_INPUT', 'BAD_INPUT', 'BAD_INPUT', '2027-03-12T10:00:00.000Z'])
  assert.equal(r.key, 'transfer.invite:t:3')
  assert.deepEqual(r.limits, [14, 60000, 6])
  assert.equal(r.unknown, 'Something changed.')
  assert.deepEqual(r.isKind, [true, false, false])
  assert.ok(Object.entries(r.texts).every(([kind, t]) => kind === 'meeting.reply.changed' || t.includes('Secretary') || t.startsWith('You ')), 'each sentence names the office (the reply notice goes to holders of a right, not of one office)')
  assert.ok(!Object.values(r.texts).some((t) => /undefined|\$\{|@/.test(t)), 'no placeholder and no address')
  assert.deepEqual(r.emailed, ['approval.replaced', 'approval.requested', 'installation.elect.set', 'mail.failed', 'mail.uncertain', 'transfer.cancelled', 'transfer.completed.former', 'transfer.completed.self', 'transfer.declined', 'transfer.rejected', 'transfer.stalled']) // the two kinds of the third review are emailed on purpose: a person was replaced, a handover waits for a person
  for (const [name, [count, required, unique]] of Object.entries(r.templates)) assert.ok(count >= 2 && required && unique, name)
  assert.deepEqual(r.sameList, [true, true, true, true], 'the chapter offices have the lodge lists of their role, and any other role or none gets the generic one')
})

test('every kind of notice that the code writes has words, and every file loads under type stripping', () => {
  const kinds = new Set()
  for (const dir of ['modules/transfers', 'modules/handover']) for (const file of readdirSync(path.join(root, 'src', dir))) {
    for (const [, kind] of strip(read(`${dir}/${file}`)).matchAll(/notify\(em, '([a-z.]+)'/g)) kinds.add(kind)
  }
  assert.ok(kinds.size >= 8, [...kinds].join())
  const words = read('modules/notices/words.ts')
  for (const kind of kinds) assert.ok(words.includes(`'${kind}':`), `no words for ${kind}`)
})

// A worker with no database behind it: a signed-out person is refused by the guard before anything is read.
test('every public function refuses a person who is not signed in, and every module loads', async () => {
  const shared = tmpFolder('akrogon-tu-')
  try {
    writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: secret, tickSecret, hosts: ['lodge.test'], database: { server: 'mariadb', url: 'mysql://nobody:none@127.0.0.1:1/none' } }), { mode: 0o600 })
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/transfers-hooks.mjs'), path.join(root, 'tests/support/transfers-worker.mjs')], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, cwd: root })
    let out = '', err = ''
    child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
    const id = '00000000-0000-4000-8000-000000000001'
    const calls = [
      ['startTransfer', { officeId: id, email: 'a@example.org' }], ['editDraft', id, {}], ['submitTransfer', id], ['approve', id, id], ['refuseApproval', id, id, 'x'], ['replaceHolderApproval', id, 'x'], ['resendInvitation', id],
      ['cancelTransfer', id], ['completeNow', id], ['continueHeld', id], ['acceptInvitation', 'a'.repeat(64)], ['declineInvitation', 'a'.repeat(64)], ['transferView', id], ['listTransfers', 'lodge'],
      ['createInstallation', 'lodge', { name: 'x' }], ['addToInstallation', id, { transferId: id }], ['submitInstallation', id], ['completeInstallation', id], ['cancelInstallation', id], ['installationView', id],
      ['tickItem', id, true], ['acceptHandoverRisk', id, 'x'], ['noticesFor'], ['markNoticeRead', id], ['markAllRead'], ['unreadCount'],
    ]
    child.stdin.write(calls.map(([call, ...args], i) => JSON.stringify({ id: i, session: null, call, args })).join('\n') + '\n')
    for (let i = 0; i < 200 && out.split('\nOUT ').length - (out.startsWith('OUT ') ? 0 : 1) < calls.length; i++) await new Promise((r) => setTimeout(r, 100))
    child.kill('SIGKILL')
    assert.match(out, /^READY/m, `the worker did not start: ${err}`)
    const answers = Object.fromEntries([...out.matchAll(/^OUT (.*)$/gm)].map((m) => JSON.parse(m[1])).map((a) => [a.id, a]))
    for (const [i, [call]] of calls.entries()) assert.equal(answers[i]?.error?.message, 'FORBIDDEN', `${call}: ${JSON.stringify(answers[i])}`)
    // invitationFor has its own answer for a person who is not signed in, and reads nothing.
  } finally { rmSync(shared, { recursive: true, force: true }) }
})

test('the source keeps the rules: no redirect, no raw SQL outside the platform, every public function starts with its own guard, jobs carry no secret', () => {
  const files = ['transfers', 'handover', 'notices'].flatMap((dir) => readdirSync(path.join(root, 'src/modules', dir)).map((f) => `modules/${dir}/${f}`))
  for (const file of files) {
    const text = strip(read(file))
    assert.doesNotMatch(text, /\bredirect\(/, `${file} calls redirect()`)
    assert.doesNotMatch(text, /\.execute\(|getConnection\(/, `${file} has raw SQL: it belongs in src/platform/db`)
    assert.doesNotMatch(text, /console\.(log|error|warn)\([^)]*(token|email|password)/i, `${file} logs something secret`)
  }
  // Each public function of the services names its guard (the permission itself, the office, the person, or the manager) before it reads or writes.
  const guards = /\b(manager|looking|requirePermission|requireForRecord|requireHolder|requireSession)\(/
  const listed = {
    'modules/transfers/service.ts': ['startTransfer', 'editDraft', 'submitTransfer', 'cancelTransfer', 'continueHeld', 'transferView', 'listTransfers'],
    'modules/transfers/approvals.ts': ['replaceHolderApproval'], 'modules/transfers/invite.ts': ['resendInvitation', 'invitationFor'], 'modules/transfers/complete.ts': ['completeNow'],
    'modules/transfers/groups.ts': ['createInstallation', 'addToInstallation', 'submitInstallation', 'cancelInstallation', 'completeInstallation', 'installationView'],
    'modules/handover/service.ts': ['tickItem', 'acceptHandoverRisk'], 'modules/notices/service.ts': ['noticesFor', 'unreadCount', 'markNoticeRead', 'markAllRead'],
  }
  for (const [file, names] of Object.entries(listed)) {
    const text = strip(read(file))
    for (const name of names) {
      const body = text.slice(text.indexOf(`export async function ${name}(`)).split(/\nexport /)[0]
      assert.ok(body.length > 40 && guards.test(body), `${file}: ${name} does not call a guard`)
      assert.ok(!/\bem\.|entityManager\(\)/.test(body.slice(0, body.search(guards))), `${file}: ${name} reads before its guard`)
    }
  }
  // approve, refuseApproval, acceptInvitation, declineInvitation are built by one function that guards.
  assert.match(strip(read('modules/transfers/approvals.ts')), /async function decide\([^]*?requireHolder\([^]*?requireSession\(/)
  assert.match(strip(read('modules/transfers/invite.ts')), /async function reply\([^]*?requireSession\(true\)/)
  // A job's payload names records and numbers only.
  for (const file of files) for (const [, body] of strip(read(file)).matchAll(/payload: (\{[^}]*\})/g)) assert.match(body, /^\{ (transferId: t\.id, seq|noticeId: row\.id)( )?\}$/, `${file}: a job carries ${body}`)
  // The invitation's token exists only where it is made and sent.
  const invite = strip(read('modules/transfers/invite.ts'))
  assert.equal([...invite.matchAll(/randomBytes\(/g)].length, 1)
  assert.doesNotMatch(strip(read('modules/audit/service.ts')), /token/i)
})

test('the first statement of every transaction is a lock: no plain read comes before it in the engine', () => {
  // Inside audited()/change() callbacks of the engine, the first awaited statement must be a lock*, a mayNow, an insert or a conditional update. A plain
  // em.find/findOne/count in the first line of a callback would open the snapshot of MariaDB and MySQL before the locks (docs/database-strategy.md).
  let seen = 0
  for (const file of ['modules/transfers/service.ts', 'modules/transfers/approvals.ts', 'modules/transfers/invite.ts', 'modules/transfers/groups.ts', 'modules/handover/service.ts', 'modules/transfers/jobs.ts']) {
    const text = strip(read(file))
    for (const [, first] of text.matchAll(/change\([^\n]*?async \((?:em|tx)\) => \{\n\s*(.*)\n/g)) { seen++; assert.match(first, /lock(Transfer|Group|Office)\(|mayNow\(|em\.create\(|nativeUpdate|insertTransfer\(|const (t|group) = await lock/, `${file}: the first statement is ${first}`) }
  }
  assert.ok(seen >= 14, `only ${seen} transactions were looked at`)
})
