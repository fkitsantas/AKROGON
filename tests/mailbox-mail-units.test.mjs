// The pure parts of reading mail (issue 86, step 4): what a message's headers become, the preview, the references, and the rules of the IMAP connection that need no server.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import './support/ts-hooks.mjs' // resolves 'server-only' and extensionless imports, as for a worker
const { wordDiff, contentDiff } = await import('../src/modules/mailbox/draft-diff.ts')
const { automaticOf, headerOf, clean, cutoff, hasAttachment, idHash, incoming, previewOf, referencesOf, textPartOf, KEEP_DAYS, MAX_MESSAGES } = await import('../src/modules/mailbox/parse.ts')
const { withImap } = await import('../src/platform/imap.ts')
const { addressesOf, contentOf, hashOf, noteOf, cautions } = await import('../src/modules/mailbox/draft-content.ts')
const { sendMessage, composeMessage } = await import('../src/platform/mail.ts')

const NOW = new Date('2026-12-10T12:00:00Z')
const message = (extra = {}) => ({ uid: 7, flags: new Set(['\\Seen']), size: 1234, internalDate: '2026-12-09T10:00:00Z',
  envelope: { date: '2026-12-09T09:00:00Z', subject: 'Summons', messageId: '<A1@Lodge.Example.org>', inReplyTo: '<root@x.org>', from: [{ name: 'The Secretary', address: 'Sec@Lodge.example.org' }], to: [{ address: 'W@x.org' }, { address: 'Y@x.org' }] },
  bodyStructure: { type: 'multipart/mixed', childNodes: [{ part: '1', type: 'text/plain' }, { part: '2', type: 'application/pdf', disposition: 'attachment' }] }, ...extra })

test('a message becomes headers, flags and a hash of its id: nothing of the body, addresses lower-cased', () => {
  const m = incoming(message(), NOW)
  assert.equal(m.uid, 7); assert.equal(m.subject, 'Summons'); assert.equal(m.fromAddress, 'sec@lodge.example.org'); assert.equal(m.fromName, 'The Secretary')
  assert.equal(m.to, 'w@x.org, y@x.org'); assert.equal(m.seen, true); assert.equal(m.flagged, false); assert.equal(m.size, 1234)
  assert.equal(m.hasAttachments, true); assert.equal(m.textPart, '1')
  assert.equal(m.idHash, idHash('a1@lodge.example.org'), 'brackets and case do not matter')
  assert.equal(m.replyHash, idHash('<ROOT@x.org>'))
  assert.match(m.idHash, /^[0-9a-f]{64}$/)
})

test('what the server sends is untrusted: control characters and line breaks go, lengths are cut, a hostile date does not pin a message to the top', () => {
  const m = incoming(message({ envelope: { subject: `Hello\r\nBcc: x@y.org\u0000${'z'.repeat(400)}`, from: [{ name: 'A‮B', address: 'a@b.org\n' }], date: '2031-01-01T00:00:00Z', messageId: '<m@x>' } }), NOW)
  assert.ok([...(m.subject + m.fromName + m.fromAddress)].every((c) => c.charCodeAt(0) > 31 && c !== '\u202E'), 'no control or direction-changing character')
  assert.equal(m.subject.length, 255)
  assert.equal(m.sentAt.toISOString(), '2026-12-09T10:00:00.000Z', 'a date years ahead falls back to the arrival time')
  assert.equal(incoming(message({ envelope: { date: 'not a date' } }), NOW).sentAt.toISOString(), '2026-12-09T10:00:00.000Z')
})

test('an empty or odd message does not throw, and one with no Message-ID is identified by its place', () => {
  const m = incoming({ uid: 3 }, NOW)
  assert.equal(m.subject, ''); assert.equal(m.fromAddress, ''); assert.equal(m.to, ''); assert.equal(m.hasAttachments, false); assert.equal(m.textPart, null); assert.equal(m.size, 0)
  assert.notEqual(m.idHash, incoming({ uid: 4 }, NOW).idHash)
  assert.equal(incoming(message({ size: -5 }), NOW).size, 0); assert.equal(incoming(message({ size: 9e15 }), NOW).size, 2_000_000_000)
  assert.equal(incoming({ uid: 1, envelope: { to: Array.from({ length: 50 }, (_, i) => ({ address: `p${i}@x.org` })) } }, NOW).to.split(', ').length, 20)
})

test('the text part is the first text/plain that is not an attachment; a single-part message is part 1', () => {
  assert.equal(textPartOf({ type: 'text/plain' }), '1')
  assert.equal(textPartOf({ type: 'multipart/alternative', childNodes: [{ part: '1', type: 'text/html' }, { part: '2', type: 'text/plain' }] }), '2')
  assert.equal(textPartOf({ type: 'multipart/mixed', childNodes: [{ part: '1', type: 'text/plain', disposition: 'attachment' }] }), null)
  assert.equal(textPartOf({ type: 'text/html' }), null); assert.equal(textPartOf(undefined), null)
  assert.equal(hasAttachment({ type: 'text/plain' }), false)
})

test('the preview is 160 characters of the text, quotes and line breaks removed, whole characters only', () => {
  assert.equal(previewOf('Dear Brother,\r\n> old quoted text\r\nSee you on Tuesday.\n\n  Fraternally'), 'Dear Brother, See you on Tuesday. Fraternally')
  assert.equal([...previewOf('x'.repeat(500))].length, 160)
  const emoji = [...previewOf('😀'.repeat(500))]
  assert.equal(emoji.length, 160); assert.ok(emoji.every((c) => c === '😀'), 'no half of a pair')
  assert.equal(previewOf(''), ''); assert.equal(clean(undefined, 5), ''); assert.equal(clean(5, 5), '')
})

test('references: the Message-IDs of the header, at most the last 20, none from nothing', () => {
  assert.deepEqual(referencesOf(Buffer.from('References: <a@x> <b@x>\r\n <c@x>\r\n\r\n')), ['<a@x>', '<b@x>', '<c@x>'])
  assert.equal(referencesOf(Buffer.from('References: ' + Array.from({ length: 40 }, (_, i) => `<m${i}@x>`).join(' '))).length, 20)
  assert.deepEqual(referencesOf(undefined), []); assert.deepEqual(referencesOf(Buffer.from('')), [])
})

test('retention is two years, and 50,000 messages a mailbox (the owner\'s decision)', () => {
  assert.equal(KEEP_DAYS, 730); assert.equal(MAX_MESSAGES, 50_000)
  assert.equal(cutoff(NOW).toISOString(), '2024-12-10T12:00:00.000Z')
})

test('the IMAP connection refuses any port but 993, and any name that points at this computer, before connecting, with only a fixed code', async () => {
  const code = (p) => p.then(() => 'no error', (e) => `${e.code}:${e.message}`)
  const login = { user: 'u', password: 'secret-pass' }
  assert.equal(await code(withImap({ host: 'mail.example.org', port: 143, ...login }, async () => {})), 'FAILED:FAILED')
  assert.equal(await code(withImap({ host: 'mail.example.org', port: 25, ...login }, async () => {})), 'FAILED:FAILED')
  assert.equal(await code(withImap({ host: 'localhost', port: 993, ...login }, async () => { assert.fail('connected') })), 'HOST_PRIVATE:HOST_PRIVATE')
  assert.equal(await code(withImap({ host: '127.0.0.1', port: 993, ...login }, async () => { assert.fail('connected') })), 'HOST_PRIVATE:HOST_PRIVATE')
  assert.equal(await code(withImap({ host: '10.1.2.3', port: 993, ...login }, async () => { assert.fail('connected') })), 'HOST_PRIVATE:HOST_PRIVATE')
})

const draft = (extra = {}) => ({ to: 'A@Example.org, b@example.org', cc: '', subject: 'Summons', body: 'Dear Brother,\r\nSee you there.', ...extra })

test('a draft: addresses lower-cased and kept once, line breaks fixed, nothing that could add a header or break the limits', () => {
  const c = contentOf(draft({ cc: 'a@example.org; c@example.org' }), null)
  assert.deepEqual(c.to, ['a@example.org', 'b@example.org']); assert.deepEqual(c.cc, ['c@example.org'], 'one who is in To is not in Cc as well')
  assert.equal(c.body, 'Dear Brother,\nSee you there.')
  const code = (f) => { try { f() } catch (e) { return e.code } return null }
  for (const bad of [{ to: '' }, { to: 'not an address' }, { to: 'a@b.org\nBcc: x@y.org' }, { subject: '' }, { subject: 'Hi\nBcc: x@y.org' }, { subject: 'x'.repeat(256) }, { body: '' }, { body: 'x'.repeat(20_001) }, { body: 'a\u0000b' }, { to: Array.from({ length: 21 }, (_, i) => `p${i}@example.org`) }, { to: 5 }])
    assert.equal(code(() => contentOf(draft(bad), null)), 'BAD_INPUT', JSON.stringify(bad).slice(0, 40))
  assert.equal(code(() => contentOf(draft(), 'not an id')), 'BAD_INPUT'); assert.equal(contentOf(draft(), '<a@b>').inReplyTo, '<a@b>')
  assert.deepEqual(addressesOf(undefined), []); assert.equal(noteOf(' fix the date '), 'fix the date'); assert.equal(code(() => noteOf('')), 'BAD_INPUT')
})

test('the approved hash covers the mailbox, every address, the subject, the text and which message it answers: any change is another hash', () => {
  const mailbox = '11111111-1111-4111-8111-111111111111', base = contentOf(draft(), '<r@x>'), h = hashOf(mailbox, base)
  assert.match(h, /^[0-9a-f]{64}$/); assert.equal(h, hashOf(mailbox, contentOf(draft(), '<r@x>')), 'the same text, the same hash')
  const others = [hashOf('22222222-2222-4222-8222-222222222222', base), hashOf(mailbox, { ...base, to: [...base.to].reverse() }), hashOf(mailbox, { ...base, cc: ['z@example.org'] }), hashOf(mailbox, { ...base, subject: 'Summons.' }), hashOf(mailbox, { ...base, body: base.body + ' ' }), hashOf(mailbox, { ...base, inReplyTo: null })]
  assert.equal(new Set([h, ...others]).size, 7)
})

test('the approver is warned of an address that has never written and is outside the lodge\'s domain, and of many recipients', () => {
  const c = contentOf(draft({ to: 'new@elsewhere.org' }), null)
  assert.equal(cautions(c, 'sec@lodge.example.org', []).length, 1)
  assert.deepEqual(cautions(c, 'sec@lodge.example.org', ['new@elsewhere.org']), [])
  assert.deepEqual(cautions(contentOf(draft({ to: 'a@lodge.example.org' }), null), 'sec@lodge.example.org', []), [])
  assert.equal(cautions(contentOf(draft({ to: Array.from({ length: 6 }, (_, i) => `p${i}@lodge.example.org`).join(',') }), null), 'sec@lodge.example.org', []).length, 1)
})

test('sending refuses a name that points at this computer before connecting, and says it was NOT sent (so trying again is safe)', async () => {
  const error = await sendMessage({ host: 'localhost', port: 465, user: 'u', password: 'p' }, { from: 'a@b.org', to: ['c@d.org'], cc: [], subject: 's', text: 't', messageId: '<m@b.org>', date: new Date(), inReplyTo: null }).then(() => null, (e) => e)
  assert.equal(error.code, 'HOST_PRIVATE'); assert.equal(error.notSent, true); assert.equal(error.message, 'HOST_PRIVATE')
})

test('the copy for the Sent folder carries the Message-ID and Date it was sent with, the recipients, the answered message and the text', async () => {
  const raw = (await composeMessage({ from: 'sec@lodge.example.org', to: ['a@example.org'], cc: ['b@example.org'], subject: 'Moved', text: 'Dear Brother', messageId: '<fixed@lodge.example.org>', date: new Date('2026-12-10T12:00:00Z'), inReplyTo: '<q1@example.org>' })).toString()
  assert.match(raw, /^Message-ID: <fixed@lodge\.example\.org>$/mi); assert.match(raw, /^Date: Thu, 10 Dec 2026 12:00:00 \+0000$/mi); assert.match(raw, /^In-Reply-To: <q1@example\.org>$/mi)
  assert.match(raw, /^To: a@example\.org$/mi); assert.match(raw, /^Cc: b@example\.org$/mi); assert.match(raw, /Dear Brother/); assert.ok(!/^Bcc:/mi.test(raw))
})

test('a word-level difference: what stays, what goes and what is added, spaces kept, nothing lost either way', () => {
  const parts = wordDiff('Dear Brother, the meeting is on Tuesday. Fraternally', 'Dear Brother, the meeting is on Thursday at seven. Fraternally')
  assert.deepEqual(parts.filter((p) => p.op === 'del').map((p) => p.text), ['Tuesday.'])
  assert.ok(/Thursday/.test(parts.filter((p) => p.op === 'add').map((p) => p.text).join('|')) && /seven\./.test(parts.filter((p) => p.op === 'add').map((p) => p.text).join('|')))
  assert.equal(parts.find((p) => p.op === 'del') && parts.indexOf(parts.find((p) => p.op === 'del')) < parts.indexOf(parts.find((p) => p.op === 'add')), true, 'removed before added')
  assert.equal(parts.filter((p) => p.op !== 'add').map((p) => p.text).join(''), 'Dear Brother, the meeting is on Tuesday. Fraternally', 'the before text can be rebuilt')
  assert.equal(parts.filter((p) => p.op !== 'del').map((p) => p.text).join(''), 'Dear Brother, the meeting is on Thursday at seven. Fraternally', 'the after text can be rebuilt')
  assert.deepEqual(wordDiff('same', 'same'), [{ op: 'same', text: 'same' }]); assert.deepEqual(wordDiff('', ''), [])
  assert.deepEqual(wordDiff('', 'new'), [{ op: 'add', text: 'new' }]); assert.deepEqual(wordDiff('old', ''), [{ op: 'del', text: 'old' }])
  const big = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' '), other = Array.from({ length: 3000 }, (_, i) => `v${i}`).join(' ')
  assert.deepEqual(wordDiff(big, other).map((p) => p.op), ['del', 'add'], 'a very long text is shown as replaced, not computed')
  const html = wordDiff('a <b>bold</b> move', 'a <i>bold</i> move'); assert.ok(html.every((p) => typeof p.text === 'string'), 'text only: markup is shown as text by the screen')
})

test('only the fields that differ are listed', () => {
  const a = { to: ['a@example.org'], cc: [], subject: 'S', body: 'one two', inReplyTo: null }
  assert.deepEqual(contentDiff(a, a), [])
  assert.deepEqual(contentDiff(a, { ...a, body: 'one three', to: ['b@example.org'] }).map((f) => f.field), ['To', 'Message'])
})

test('automatic mail is told by its headers and by the mail system\'s own address; a person\'s mail is not', () => {
  const h = (text) => Buffer.from(text.replace(/\n/g, '\r\n'))
  assert.equal(automaticOf(h('Auto-Submitted: auto-replied\n'), 'a@example.org'), true)
  assert.equal(automaticOf(h('Auto-Submitted: no\n'), 'a@example.org'), false)
  assert.equal(automaticOf(h('Precedence: bulk\n'), 'a@example.org'), true); assert.equal(automaticOf(h('Precedence: first-class\n'), 'a@example.org'), false)
  assert.equal(automaticOf(undefined, 'MAILER-DAEMON@example.org'.toLowerCase()), true); assert.equal(automaticOf(undefined, 'postmaster@example.org'), true)
  assert.equal(automaticOf(h(''), 'brother@example.org'), false)
  assert.equal(headerOf(h('References: <a@x>\n <b@x>\nOther: y\n'), 'references'), '<a@x> <b@x>', 'a folded header is joined')
  assert.deepEqual(referencesOf(h('Auto-Submitted: <x@y>\nReferences: <a@x> <b@x>\n')), ['<a@x>', '<b@x>'], 'only the References header')
})
