import { IsolationLevel, LockMode, UniqueConstraintViolationException } from '@mikro-orm/core'
import { Migration } from '@mikro-orm/migrations'
import { randomUUID } from 'node:crypto'
import { open, Office, Assignment, Job } from './model.ts'
const [url, server, phase] = process.argv.slice(2)
const orm = await open(url!, server!)
let failed = 0
const check = (n: string, ok: boolean, v: unknown) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', n, typeof v === 'string' ? v : JSON.stringify(v)) }
const iso = { isolationLevel: IsolationLevel.READ_COMMITTED }
const drift = async () => (await orm.schema.getUpdateSchemaSQL({ wrap: false })).trim()
const dupErr = (e: any) => e instanceof UniqueConstraintViolationException
if (phase === '1') {
  const done = await orm.migrator.up()
  check('v1 migration', done.length === 1, done.map((m: any) => m.name))
  const d = await drift(); check('no drift v1', d === '', d || 'models match database')
  const at = new Date('2026-03-29T01:30:00.123Z'), a = randomUUID()
  const mk = (em: any, email: string) => em.create(Office, { name: 'x', email, feeMinor: 9007199254740993n, enabled: true, settings: { a: [1, 'é'] }, createdAt: at })
  let em = orm.em.fork(); const o = mk(em, 'info@example.com'); await em.flush(); const id = o.id
  const r = await orm.em.fork().findOneOrFail(Office, id)
  check('utc', r.createdAt.getTime() === at.getTime(), r.createdAt)
  check('bigint', r.feeMinor === 9007199254740993n, `${typeof r.feeMinor} ${r.feeMinor}`)
  check('boolean', r.enabled === true, `${typeof r.enabled} ${r.enabled}`)
  check('json', r.settings.a[1] === 'é', typeof r.settings)
  const ins = async (email: string) => { const em = orm.em.fork(); mk(em, email); return em.flush().then(() => 'inserted', (e: any) => dupErr(e) ? 'duplicate' : String(e)) }
  const raw = await ins('INFO@example.com'), same = await ins('info@example.com')
  check('email', raw === 'inserted' && same === 'duplicate', { raw, same })
  const assign = async (h: string) => { const em = orm.em.fork(); em.create(Assignment, { office: id, holderId: h, activeKey: id, startedAt: at }); await em.flush() }
  await assign(a)
  check('one active holder', await assign(randomUUID()).then(() => false, dupErr), 'second active insert')
  const transfer = (from: string, to: string, twoStep = true) => orm.em.fork().transactional(async (em: any) => {
    await em.findOneOrFail(Office, id, { lockMode: LockMode.PESSIMISTIC_WRITE })
    const cur = await em.findOne(Assignment, { activeKey: id, holderId: from }); if (!cur) throw new Error('STALE_HOLDER')
    cur.endedAt = new Date(); cur.activeKey = null
    if (twoStep) await em.flush()
    em.create(Assignment, { office: id, holderId: to, activeKey: id, startedAt: new Date() })
  }, iso)
  const t = await Promise.allSettled([transfer(a, randomUUID()), transfer(a, randomUUID())])
  check('concurrent transfer', t.filter(x => x.status === 'fulfilled').length === 1, t.map(x => x.status === 'rejected' ? String(x.reason).slice(0, 90) : 'ok'))
  const cur = await orm.em.fork().findOneOrFail(Assignment, { activeKey: id })
  console.log('INFO single-flush transfer:', await transfer(cur.holderId, randomUUID(), false).then(() => 'works', (e: any) => e.constructor.name))
  for (let i = 0; i < 50; i++) { const em = orm.em.fork(); em.create(Job, { idempotencyKey: `k${i}`, runAt: new Date(Date.now() - 1000) }); await em.flush() }
  const got: string[] = []
  const run = async () => { for (;;) { const em = orm.em.fork()
    const j = await em.findOne(Job, { status: 'queued', runAt: { $lte: new Date() } }, { orderBy: { runAt: 'asc', id: 'asc' } }); if (!j) return
    if (await em.nativeUpdate(Job, { id: j.id, status: 'queued' }, { status: 'running', claimToken: randomUUID() }) === 1) got.push(j.id) } }
  await Promise.all([run(), run()])
  check('claim job', got.length === 50 && new Set(got).size === 50, `${got.length} claims, ${new Set(got).size} distinct`)
} else {
  const before = await orm.em.fork().getConnection().execute('select count(*) as c from offices')
  const done = await orm.migrator.up()
  check('v2 migration', done.length === 1, done.map((m: any) => m.name))
  const d = await drift(); check('no drift v2', d === '', d || 'models match database')
  const rows = await orm.em.fork().find(Office, {})
  check('data kept', rows.length === Number(before[0].c) && rows.length > 0 && rows.every((r: any) => r.description === null), `${rows.length} rows`)
  class Bad extends Migration { override name = 'Bad'; override up() { this.addSql('create table half_done (id int)'); this.addSql('create table broken (') } }
  const orm2 = await open(url!, server!, { migrationsList: [Bad] })
  const err = await orm2.migrator.up().then(() => null, (e: any) => e)
  const left = await orm.em.fork().getConnection().execute('select 1 from half_done').then(() => true, () => false)
  check('failed migration', !!err && left === !url!.startsWith('postgres'), `half_done left behind: ${left}`)
  await orm2.close(true)
}
await orm.close(true); process.exit(failed ? 1 : 0)
