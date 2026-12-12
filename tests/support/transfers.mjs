// Helpers for the handover tests: a database of its own with the migrations applied, worker processes that run the real services with the real guards
// (transfers-worker.mjs), people with real sessions, offices and assignments put in by SQL, handovers put in by SQL where the test is about a race and not
// about the road to it, a test mail server, and failures placed in the database itself: a trigger that raises an error, or sleeps, on one statement.
// Times are written in SQL, never as JavaScript dates: the computer's time zone must not matter (the workers run in Asia/Kolkata on purpose).
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { secret, tickSecret } from './app.mjs'
import { sleep } from './backups.mjs'
import { ADMIN_OFFICE, mailSettings, ownDatabase, smtpServer } from './sign-in.mjs'
import { tmpFolder } from './tmp.mjs'
import { alone } from './one-poller.mjs'

const root = path.resolve(import.meta.dirname, '../..')
const flags = ['-r', path.join(root, 'tests/support/die-with-parent.cjs'), '--experimental-strip-types', '--no-warnings', '--import']
/** SHA-256 of a value, in hex: how the app stores a session token. */
export const sha256 = (value) => createHash('sha256').update(value).digest('hex')
export { ADMIN_OFFICE }

// One worker process. call() answers { ok, result } or { error: { code, message, detail } }. kill() is SIGKILL: the process is gone at once.
function startWorker(shared, env) {
  const child = spawn(process.execPath, [...flags, path.join(root, 'tests/support/transfers-hooks.mjs'), path.join(root, 'tests/support/transfers-worker.mjs')], {
    env: { PATH: process.env.PATH, TZ: 'Asia/Kolkata', AKROGON_SHARED: shared, ...env }, cwd: root,
  })
  let log = '', buffer = '', next = 0
  const waiting = new Map()
  let ready
  const started = new Promise((resolve) => { ready = resolve })
  const gone = new Promise((resolve) => child.once('exit', resolve))
  child.stderr.on('data', (d) => { log += d })
  child.stdout.on('data', (d) => {
    buffer += d
    for (let eol = buffer.indexOf('\n'); eol >= 0; eol = buffer.indexOf('\n')) {
      const line = buffer.slice(0, eol); buffer = buffer.slice(eol + 1)
      if (line === 'READY') ready()
      else if (line.startsWith('OUT ')) { const answer = JSON.parse(line.slice(4)); waiting.get(answer.id)?.(answer); waiting.delete(answer.id) }
      else log += line + '\n'
    }
  })
  child.once('exit', () => { for (const resolve of waiting.values()) resolve({ error: { code: 'WORKER_GONE', message: 'the worker process ended' } }); waiting.clear() })
  return {
    log: () => log, gone,
    async call(session, name, ...args) {
      await started
      return new Promise((resolve) => { const id = ++next; waiting.set(id, resolve); child.stdin.write(JSON.stringify({ id, session, call: name, args }) + '\n') })
    },
    kill: () => child.kill('SIGKILL'),
    stop: () => { child.kill('SIGKILL'); return gone },
  }
}

// Runs the migrations of this release on the database, with the source, as the restore tests do.
async function migrate(shared) {
  const child = spawn(process.execPath, [...flags.slice(0, 2), '--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify({ action: 'migrate' })], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  const code = await new Promise((resolve) => child.once('exit', resolve))
  if (code !== 0 || !/^RESULT /m.test(out)) throw new Error(`the migrations failed: ${out}${err}`)
}

/**
 * A world for one test file: a database of its own with this release's migrations applied, a test mail server unless mail is false, a shared folder with config.json,
 * and worker processes (w.worker(i)) that run the real services with the real guards. w.close() stops it all; call it in after().
 * Also on w: user, session, person, office, assign, holder, seed (a handover put in by SQL), ok and refused (a call that must pass or must be refused), kill, inject (a failure in the database).
 */
export async function world(server, { mail = true } = {}) {
  const d = await ownDatabase(server, 'transfers')
  const smtp = mail ? await smtpServer() : null
  const shared = tmpFolder('akrogon-tr-')
  const config = { pilotSecret: secret, tickSecret, hosts: ['lodge.test'], database: d.database, ...(smtp ? await mailSettings(smtp) : {}) }
  writeFileSync(path.join(shared, 'config.json'), JSON.stringify(config), { mode: 0o600 })
  await migrate(shared)
  const env = smtp ? { NODE_EXTRA_CA_CERTS: smtp.certificate } : {}
  const workers = []
  const w = { d, smtp, shared, postgres: d.postgres, q: d.q, workers }
  w.worker = (i = 0) => (workers[i] ??= startWorker(shared, env))
  // The answer of a call, or its error. ok() throws a readable error when the call was refused: the tests that expect success use it.
  w.call = (i, session, name, ...args) => w.worker(i).call(session, name, ...args)
  w.ok = async (session, name, ...args) => {
    const answer = await w.call(0, session, name, ...args)
    if (!answer.ok) throw new Error(`${name} was refused: ${JSON.stringify(answer.error)} ${w.worker(0).log().slice(-800)}`)
    return answer.result
  }
  w.refused = async (session, name, ...args) => { const answer = await w.call(0, session, name, ...args); return answer.ok ? 'OK' : (answer.error.code ?? answer.error.message) }
  w.count = async (sql, values = []) => Number((await d.q(`select count(*) as n from ${sql}`, values))[0].n)

  // ---- people, offices, seats ----
  const unique = (() => { let n = 0; return (who) => `${who}${++n}-${Math.random().toString(36).slice(2, 7)}@example.org` })()
  w.email = unique
  w.user = async (email = unique('person')) => {
    const found = (await d.q('select id from users where email = ?', [email]))[0]
    if (found) return found.id
    const id = randomUUID()
    await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [id, email])
    return id
  }
  // A session: signed in `minutes` minutes ago. The token is returned, and only its hash is stored, as the app does.
  w.session = async (userId, minutes = 1) => {
    const token = randomBytes(32).toString('hex')
    await d.q(`insert into sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at) values (?, ?, ?, ${d.ago(minutes * 60)}, ${d.ago(0)}, ${d.ago(-43200)})`, [randomUUID(), userId, sha256(token)])
    return token
  }
  w.office = async (name, { seats = 1, permissions = [], id = randomUUID(), body = 'lodge', role = null } = {}) => {
    await d.q(`insert into offices (id, name, body, role, head_marker, seats, sort_order, created_at) values (?, ?, ?, ?, ?, ?, 1, ${d.ago(0)})`, [id, name, body, role, ['master', 'first-principal'].includes(role) ? 1 : null, seats])
    for (const permission of permissions) await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, 'holder', permission])
    return id
  }
  w.assign = async (officeId, userId, { seat, capacity = 'holder' } = {}) => {
    const id = randomUUID()
    // The Administrator office has many holders in one database (each test brings its own): the next free seat unless one is asked for.
    if (seat === undefined) seat = officeId === ADMIN_OFFICE ? Number((await d.q('select coalesce(max(seat), 0) + 1 as n from office_assignments where office_id = ? and capacity = ? and active_marker = 1', [officeId, capacity]))[0].n) : 1
    await d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) values (?, ?, ?, ?, ?, ${d.ago(3600)}, 1)`, [id, officeId, userId, capacity, seat])
    return id
  }
  // The Administrator office with its holder (as the first Administrator's action leaves it).
  w.administrator = async (email = unique('admin')) => {
    const userId = await w.user(email)
    if (!(await d.q('select 1 as n from offices where id = ?', [ADMIN_OFFICE])).length) await d.q(`insert into offices (id, name, created_at) values (?, 'Administrator', ${d.ago(0)})`, [ADMIN_OFFICE])
    const assignment = await w.assign(ADMIN_OFFICE, userId)
    return { email, userId, assignment, session: await w.session(userId) }
  }
  // A person who holds `office` (made if given a name), signed in now.
  w.holder = async (officeId, { email = unique('holder'), minutes = 1 } = {}) => {
    const userId = await w.user(email)
    return { email, userId, assignment: await w.assign(officeId, userId), session: await w.session(userId, minutes) }
  }
  w.person = async ({ email = unique('person'), minutes = 1 } = {}) => { const userId = await w.user(email); return { email, userId, session: await w.session(userId, minutes) } }

  // The settings rows of the bodies that are open, as the setup writes them: slot 1 is the lodge's, slot 2 the chapter's. With none, the lodge alone is open.
  // The bodies named are open: a row that is not there is made, one that is there is opened (and keeps the name a test gave it). It closes none.
  w.openBodies = async (...slots) => {
    for (const slot of slots) {
      if ((await d.q('select 1 as n from lodge_settings where slot = ?', [slot])).length) await d.q('update lodge_settings set closed_at = null where slot = ?', [slot])
      else await d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at) values (?, 1, ?, ?, 'Test', 1, 1, ${d.ago(0)})`, [slot, slot === 1 ? 'The Test Lodge' : 'The Test Chapter', String(slot)])
    }
  }

  // ---- a handover put in by SQL (for the tests about races and failures) ----
  // approvals: ids of the offices that approved. By default the outgoing holder is the one who gave the holder's approval; `approvedBy` (a user id) says who gave them all. It does not go through the invitation: the road to `accepted` has its own tests.
  w.seed = async ({ office, outgoing = null, incoming, createdBy, status = 'accepted', seat = 1, group = null, effective = null, approvals = [], approvedBy = null, held = false }) => {
    const id = randomUUID()
    const policy = JSON.stringify({ timing: 'before_invitation', approvals: approvals.map((officeId) => ({ kind: officeId === office ? 'holder' : 'office', officeId })), inviteDays: 14 })
    const open = ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired'].includes(status)
    await d.q(
      `insert into office_transfers (id, office_id, group_id, outgoing_assignment_id, incoming_email, incoming_user_id, capacity, seat, status, open_marker, policy, effective_at, invitation_seq, invitation_requested_at, accepted_at, held_at, created_by, created_by_office, created_at, updated_at, completed_at)
       values (?, ?, ?, ?, ?, ?, 'holder', ?, ?, ?, ?, ${effective ?? 'null'}, ?, ${status === 'invited' ? d.ago(3600) : 'null'}, ${status === 'accepted' ? d.ago(60) : 'null'}, ${held ? d.ago(5) : 'null'}, ?, null, ${d.ago(120)}, ${d.ago(120)}, null)`,
      [id, office, group, outgoing?.assignment ?? null, incoming.email, status === 'accepted' ? incoming.userId : null, seat, status, open ? 1 : null, policy, status === 'invited' ? 1 : 0, createdBy],
    )
    for (const officeId of approvals) await d.q(`insert into transfer_approvals (id, transfer_id, required_office_id, decision, decided_by, replaced, decided_at) values (?, ?, ?, 'approved', ?, ${d.postgres ? 'false' : '0'}, ${d.ago(90)})`, [randomUUID(), id, officeId, approvedBy ?? (officeId === office ? (outgoing?.userId ?? null) : null)])
    return id
  }
  w.group = async (name, createdBy, { effective = null, body = 'lodge' } = {}) => {
    const id = randomUUID()
    await d.q(`insert into transfer_groups (id, name, body, effective_at, status, created_by, created_at) values (?, ?, ?, ${effective ?? 'null'}, 'open', ?, ${d.ago(100)})`, [id, name, body, createdBy])
    return id
  }
  w.holders = (officeId) => w.count("office_assignments where office_id = ? and active_marker = 1", [officeId])
  w.status = async (id) => (await d.q('select status from office_transfers where id = ?', [id]))[0].status
  w.actions = async (like = '%') => (await d.q('select action from audit_entries where action like ? order by created_at, id', [like])).map((r) => r.action)

  // ---- the mail ----
  // The link in the newest message to an address, and the token in it.
  // The mail is quoted-printable: a long line is cut with "=" and a line break, which is taken out first.
  const plain = (m) => m.body.replace(/=\r?\n/g, '')
  w.linkFor = (address, path = 'invite') => { for (const m of [...smtp.messages].reverse()) { const hit = m.to.includes(address) && plain(m).match(new RegExp(`/${path}/([0-9a-f]{64})`)); if (hit) return hit[1] } }
  // Runs the jobs that are due (the invitation emails, the notice emails, the due job).
  // The tick's job is keyed by the minute, so a second one in the same minute is the same job: a finished one is removed first, as a new minute would.
  w.enqueueDue = async () => { await d.q("delete from jobs where kind = 'transfers.due' and status <> 'queued'"); return w.ok(null, 'enqueueDue') }
  w.run = async (i = 0, budget = 8000) => { const answer = await w.call(i, null, 'runDue', budget); if (!answer.ok) throw new Error(JSON.stringify(answer.error)); return answer.result }

  // ---- the database says what is happening ----
  // How many deadlocks the server has seen (null where it does not say): a deadlock the engine retried would otherwise hide.
  w.deadlocks = async () => d.postgres
    ? Number((await d.q('select deadlocks as n from pg_stat_database where datname = current_database()'))[0].n)
    : ((await d.q("show global status like 'Innodb_deadlocks'"))[0]?.Value ?? null) === null ? null : Number((await d.q("show global status like 'Innodb_deadlocks'"))[0].Value)
  w.waiting = async () => Number((await d.q(d.postgres
    ? "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"
    : "select count(*) as n from information_schema.innodb_trx t join information_schema.processlist p on p.id = t.trx_mysql_thread_id where t.trx_state = 'LOCK WAIT' and p.db = database()"))[0].n)
  // The 150 ms is deliberate: MariaDB serves innodb_trx from a cache that is renewed only when nobody has read it for 100 ms, so a faster poll never sees a new wait.
  w.waitFor = async (n, what = w.waiting, label = 'lock waits') => { if (await alone(async () => { for (let i = 0; i < 120; i++) { if ((await what()) >= n) return true; await sleep(150) } return false })) return; throw new Error(`fewer than ${n} ${label}; database: ${JSON.stringify(await d.q(d.postgres ? "select state, wait_event_type, left(query, 120) as query from pg_stat_activity where datname = current_database()" : 'select id, state, left(info, 120) as info from information_schema.processlist'))}; worker logs: ${workers.map((x) => x?.log().slice(-600)).join(' | ')}`) }
  w.sleeping = async () => Number((await d.q(d.postgres
    ? "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event = 'PgSleep'"
    : "select count(*) as n from information_schema.processlist where state like 'User sleep%'"))[0].n)
  // A lock held from the test's own connection, so that the order of the calls behind it is certain: the calls are started inside `during`, the lock is let
  // go when `during` returns, and the answers are those of the calls it started.
  w.holding = async (sql, values, during) => {
    const { connect } = await import('./backups.mjs')
    const c = await connect(d.database)
    let n = 0
    const run = (text, params = []) => { n = 0; return c.query(d.postgres ? text.replace(/\?/g, () => `$${++n}`) : text, params) }
    await run('begin')
    const started = []
    try { await run(sql, values); await during(started, run) } finally { await run('commit'); await c.end() }
    return Promise.all(started)
  }

  // ---- failures placed in the database ----
  // inject({ table, event: 'insert'|'update'|'delete', when: { column: value } (optional), action: 'fail'|'sleep' }) -> remove().
  // 'fail' raises an error on that statement (so the transaction fails there); 'sleep' holds it for 2 seconds (so the test can kill the process).
  let triggers = 0
  w.inject = async ({ table, event, when = null, action = 'fail' }) => {
    const name = `inj_${++triggers}`
    const row = event === 'delete' ? 'old' : 'new'
    const cond = when ? Object.entries(when).map(([column, value]) => `${row}.${column} = '${String(value).replace(/'/g, "''")}'`).join(' and ') : 'true'
    if (d.postgres) {
      const body = action === 'sleep' ? 'perform pg_sleep(2);' : "raise exception 'injected';"
      await d.q(`create function ${name}() returns trigger language plpgsql as $$ begin if ${cond} then ${body} end if; return ${row}; end $$`)
      await d.q(`create trigger ${name} before ${event} on ${table} for each row execute function ${name}()`)
      return async () => { await d.q(`drop trigger ${name} on ${table}`); await d.q(`drop function ${name}()`) }
    }
    const body = action === 'sleep' ? 'set @slept = sleep(2);' : "signal sqlstate '45000' set message_text = 'injected';"
    await d.q(`create trigger ${name} before ${event} on ${table} for each row begin if ${cond} then ${body} end if; end`)
    return async () => { await d.q(`drop trigger ${name}`) }
  }

  // The process is killed at once, as a power cut or an out-of-memory kill would; the next call to this worker number starts a new one.
  w.kill = async (i = 0) => { const x = workers[i]; workers[i] = undefined; x.kill(); await x.gone }

  // A server notices a dead client only when it next talks to it, so a statement that is asleep in a trigger would still finish and commit. The sleeper is
  // ended here, as the server ends it once it notices: the statement is undone, as with a real kill.
  w.endSleepers = async () => {
    if (d.postgres) await d.q("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and wait_event = 'PgSleep'")
    else for (const r of await d.q("select id from information_schema.processlist where state like 'User sleep%'")) await d.q(`kill connection ${Number(r.id)}`)
  }

  w.close = async () => {
    await Promise.all(workers.map((x) => x?.stop()))
    smtp?.close()
    rmSync(shared, { recursive: true, force: true })
    await d.drop()
  }
  return w
}
