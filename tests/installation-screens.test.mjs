// The pure parts of the Installation screens and emails (issue 128, steps B6 and B7 of 90): the words, the emails' texts drawn in the branded email, the menu entry. No database, no
// browser; the pages themselves need a build, and the services need a database (tests/installation-mail-database.test.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
const run = (script) => {
  const done = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', script], { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const load = (file) => `await import(${JSON.stringify(new URL(`../${file}`, import.meta.url).href)})`

test('every refusal the Installation services give has a sentence on the screens, and what the service adds is put into the words', () => {
  const r = run(`const w = ${load('src/app/(members)/installation/words.ts')}; const codes = ['FORBIDDEN','NOT_FOUND','BAD_INPUT','CHANGED','RESTART','BUSY','NO_ROLE','HEAD_HOLDS','NO_HOLDER','NO_SUGGESTION','SELF','CHAIR_ITEM','OPEN_TRANSFER','NO_MEETING','NO_ELECT','BAD_MEETING','PAST_DATE','HAS_PLAN','INSTALLATION_DONE','INSTALLATION_PASSED','NOTHING_TO_SEND','LIMIT','NOT_READY','ALREADY_DONE','ALREADY_CANCELLED','HOLDER_CHANGED'];
    console.log(JSON.stringify({ known: codes.map(w.known), undecided: w.explain('UNDECIDED', ['Secretary', 'Treasurer']), soon: w.explain('TOO_SOON', { seconds: 12.2 }), none: w.explain('UNDECIDED'), other: w.explain('SOMETHING_NEW') }))`)
  assert.ok(r.known.every(Boolean))
  assert.match(r.undecided, /Secretary, Treasurer/); assert.match(r.undecided, /Keep everyone not yet decided/)
  assert.match(r.soon, /13 seconds/); assert.match(r.none, /not everyone is decided/i); assert.match(r.other, /support@akrogon\.org/)
})

test('the welcome says the office, the lodge, the day and how to sign in; a withdrawal and a cancellation promise nothing and carry no address to follow', () => {
  const r = run(`const m = ${load('src/modules/installation/mail-words.ts')}; const f = { office: 'Secretary', lodge: 'Quoin Lodge', when: '12 October 2027 at 22:00', signIn: 'https://lodge.example/sign-in', holder: true };
    console.log(JSON.stringify(['welcome', 'moved', 'withdrawn', 'cancelled'].map((k) => m.mailWords(k, f))))`)
  const [welcome, moved, withdrawn, cancelled] = r
  assert.match(welcome.subject, /Secretary/); assert.match(welcome.body, /Secretary of Quoin Lodge/); assert.match(welcome.body, /12 October 2027 at 22:00/); assert.match(welcome.body, /from its present holder/)
  assert.match(welcome.body, /no reply is needed/); assert.match(welcome.body, /Nothing is granted before that day/); assert.match(welcome.body, /\n\nhttps:\/\/lodge\.example\/sign-in\n/)
  assert.match(moved.body, /12 October 2027/)
  for (const m of [moved, withdrawn, cancelled]) assert.doesNotMatch(m.body, /https?:/, 'only the welcome carries an address')
  assert.match(withdrawn.body, /not to take over/); assert.match(cancelled.body, /cancelled/)
})

test('the welcome is drawn as a branded email with the sign-in address as a button, and the plain text carries the same words', () => {
  const r = run(`const m = ${load('src/modules/installation/mail-words.ts')}; const h = ${load('src/platform/mail-html.ts')};
    const w = m.mailWords('welcome', { office: 'Secretary', lodge: 'Quoin Lodge', when: '12 October 2027', signIn: 'https://lodge.example/sign-in', holder: false });
    console.log(JSON.stringify({ html: h.mailHtml({ subject: w.subject, text: w.body, lodgeName: 'Quoin Lodge', hosts: ['lodge.example'] }), text: w.body }))`)
  assert.match(r.html, /<a [^>]*href="https:\/\/lodge\.example\/sign-in"/, 'a button, not a bare line')
  assert.match(r.html, /Quoin Lodge/); assert.match(r.html, /Nothing is granted before that day/); assert.doesNotMatch(r.html, /<script|<form|<img/i)
})

test('the menu shows the Installation to a person with a part in it, and to nobody else, whatever offices they hold', () => {
  const r = run(`const m = ${load('src/modules/offices/menu.ts')};
    const names = (menu) => menu.links.map((l) => l.label);
    console.log(JSON.stringify({ none: names(m.menuFor([['meetings.view']], true)), elect: names(m.menuFor([], true, m.ITEMS, [], {}, true)), out: names(m.menuFor([], false, m.ITEMS, [], true)) }))`)
  assert.ok(!r.none.includes('Installation'))
  assert.deepEqual(r.elect.filter((x) => x === 'Installation'), ['Installation'], 'the Master Elect holds no office right and still sees it')
  assert.ok(!r.out.includes('Installation'), 'not signed in')
})

test('the steps of the Installation follow the plan', () => {
  const r = run(`const w = ${load('src/app/(members)/installation/words.ts')}; console.log(JSON.stringify([null, 'elect', 'confirmed'].map(w.stepAt).concat([w.mailWord('failed', true), w.mailWord(null, false), w.mailWord(null, true), w.mailTone('uncertain') ?? 'none'])))`)
  assert.deepEqual(r.slice(0, 3), [1, 2, 3])
  assert.match(r[3], /not sent/); assert.match(r[4], /when you confirm/); assert.match(r[5], /not queued/); assert.equal(r[6], 'warn')
})

test('a handover arranged by the Master Elect says what it is and what to expect', () => {
  const r = run(`const w = ${load('src/app/(members)/handovers/words.ts')};
    const v = { status: 'arranged', displayStatus: 'arranged', held: false, approvals: [], incomingEmail: 'new@example.org', effectiveAt: '2027-10-12T21:00:00.000Z', zone: 'Europe/London' };
    console.log(JSON.stringify({ state: w.stateWord(v), waits: w.waits(v, { email: 'a@b.c', manage: true, holds: new Set(), adminReplace: false }), nodate: w.waits({ ...v, effectiveAt: null }, { email: 'a@b.c', manage: true, holds: new Set(), adminReplace: false }), closed: w.isClosed('arranged') }))`)
  assert.equal(r.state, 'Arranged for the Installation')
  assert.match(r.waits.line, /new@example\.org takes over on 12 October 2027/); assert.match(r.waits.line, /Nobody has to approve or accept/); assert.equal(r.waits.mine, false)
  assert.match(r.nodate.line, /on the calendar again/); assert.equal(r.closed, false)
})
