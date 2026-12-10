// The pure parts of reading mail (issue 86, step 4): what a message's headers become, the preview, the references, and the rules of the IMAP connection that need no server.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import './support/ts-hooks.mjs' // resolves 'server-only' and extensionless imports, as for a worker
const { clean, cutoff, hasAttachment, idHash, incoming, previewOf, referencesOf, textPartOf, KEEP_DAYS, MAX_MESSAGES } = await import('../src/modules/mailbox/parse.ts')
const { withImap } = await import('../src/platform/imap.ts')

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
  assert.equal(referencesOf(Buffer.from(Array.from({ length: 40 }, (_, i) => `<m${i}@x>`).join(' '))).length, 20)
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
