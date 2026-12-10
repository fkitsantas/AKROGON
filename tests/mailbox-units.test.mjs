// The pure parts of the mailboxes (issue 86): sealed credentials and what the connection form may contain. No database, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sealWith, unsealWith } from '../src/platform/seal.ts'
import { addressOf, hostOf, passwordOf, portOf, usernameOf } from '../src/modules/mailbox/schemas.ts'

const K1 = { id: 1, key: 'a'.repeat(64) }, K2 = { id: 2, key: 'b'.repeat(64) }
const code = (f) => { try { f() } catch (e) { return e.code } return null }
const WHERE = 'mailboxes:11111111-1111-4111-8111-111111111111:credential'

test('a sealed password opens only with its key and the same table, row and column', () => {
  const sealed = sealWith(K1, WHERE, 'pässword €')
  assert.match(sealed, /^v1\.1\.[A-Za-z0-9_-]+$/)
  assert.ok(!sealed.includes('ssword'), 'the text is not in the sealed value')
  assert.equal(unsealWith([K2, K1], WHERE, sealed), 'pässword €', 'an older key in the list still opens it')
  assert.equal(code(() => unsealWith([K1], 'mailboxes:22222222-2222-4222-8222-222222222222:credential', sealed)), 'SEAL_BAD', 'moved to another row')
  assert.equal(code(() => unsealWith([K1], 'mailboxes:11111111-1111-4111-8111-111111111111:other', sealed)), 'SEAL_BAD', 'moved to another column')
  assert.equal(code(() => unsealWith([K2], WHERE, sealed)), 'SEAL_BAD', 'key not in the list')
  assert.equal(code(() => unsealWith([K1, { id: 1, key: 'c'.repeat(64) }].slice(1), WHERE, sealed)), 'SEAL_BAD', 'same id, wrong key')
})

test('every sealing is different, and damage of any kind is SEAL_BAD with nothing more said', () => {
  const a = sealWith(K1, WHERE, 'same'), b = sealWith(K1, WHERE, 'same')
  assert.notEqual(a, b, 'a fresh nonce each time')
  const [v, id, data] = a.split('.'), raw = Buffer.from(data, 'base64url')
  raw[raw.length - 1] ^= 1
  for (const bad of ['', 'x', 'v2.1.' + data, `${v}.${id}.`, `${v}.${id}.${raw.toString('base64url')}`, `${a}.extra`, `${v}.${id}.${data.slice(0, 20)}`]) {
    try { unsealWith([K1], WHERE, bad); assert.fail(bad) } catch (e) { assert.equal(e.message, 'SEAL_BAD') }
  }
})

test('an empty password and a long one seal and open', () => {
  assert.equal(unsealWith([K1], WHERE, sealWith(K1, WHERE, '')), '')
  const long = 'x'.repeat(512)
  assert.equal(unsealWith([K1], WHERE, sealWith(K1, WHERE, long)), long)
})

test('an address is one plain lower-case address, nothing else', () => {
  assert.equal(addressOf('  Secretary@Lodge.Example.ORG '), 'secretary@lodge.example.org')
  for (const bad of [undefined, null, 5, '', 'a', 'a@b', 'a@@b.org', 'a b@c.org', 'a@c.org\nBcc: x@y.org', '<a@c.org>', 'Name <a@c.org>', 'a@c.org,b@c.org', `${'x'.repeat(65)}@c.org`, `a@${'x'.repeat(250)}.org`]) assert.equal(code(() => addressOf(bad)), 'BAD_INPUT', String(bad))
})

test('a host is a public name or address and never a URL, a port, a login, the machine itself or a private range', () => {
  assert.equal(hostOf(' Mail.Example.org. '), 'mail.example.org')
  assert.equal(hostOf('203.0.113.7'), '203.0.113.7')
  for (const bad of [undefined, 3, '', 'localhost', 'mail', 'imap://mail.example.org', 'mail.example.org:993', 'user@mail.example.org', 'mail.example.org/x', 'a b.org', 'mail.localhost', 'printer.local', 'db.internal', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '[::1]', '::1', 'exämple.org', 'x'.repeat(254) + '.org']) assert.equal(code(() => hostOf(bad)), 'BAD_INPUT', String(bad))
  assert.equal(hostOf('172.32.0.1'), '172.32.0.1', 'just outside the private range')
})

test('ports, user names and passwords', () => {
  assert.equal(portOf('993'), 993); assert.equal(portOf(465), 465); assert.equal(portOf(' 587 '), 587)
  for (const bad of [0, 65536, -1, 1.5, '', 'abc', '99999', '1e3', null, undefined, '0x50']) assert.equal(code(() => portOf(bad)), 'BAD_INPUT', String(bad))
  assert.equal(usernameOf(' sec@lodge.org '), 'sec@lodge.org')
  for (const bad of ['', '  ', 'a\nb', 'a\u0000b', 5, 'x'.repeat(255)]) assert.equal(code(() => usernameOf(bad)), 'BAD_INPUT')
  assert.equal(passwordOf(' keep spaces '), ' keep spaces ', 'a password is kept exactly as typed')
  for (const bad of ['', 'a\nb', 'a\u0000', 'x'.repeat(513), null, 7]) assert.equal(code(() => passwordOf(bad)), 'BAD_INPUT')
})

test('an address is private unless it is public: every range a form could aim the server at', async () => {
  const { isPrivateAddress, classify } = await import('../src/platform/net-check.ts')
  for (const a of ['127.0.0.1', '10.0.0.1', '172.20.1.1', '192.168.0.9', '169.254.169.254', '100.100.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1', '::', '::1', 'fd00::1', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.1.1.1', '::ffff:7f00:1', '2001:db8::1', 'not an address', '']) assert.equal(isPrivateAddress(a), true, a)
  for (const a of ['8.8.8.8', '203.0.113.7', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPrivateAddress(a), false, a)
  assert.equal(classify({ code: 'EAUTH', message: 'Invalid login: 535 user bob@example.org' }), 'LOGIN_FAILED')
  assert.equal(classify({ code: 'ESOCKET', message: 'self-signed certificate' }), 'TLS_FAILED')
  assert.equal(classify({ code: 'ETIMEDOUT' }), 'CONNECT_FAILED')
  assert.equal(classify({ code: 'HOST_PRIVATE' }), 'HOST_PRIVATE')
  assert.equal(classify(new Error('secret banner')), 'FAILED')
  assert.equal(classify(undefined), 'FAILED')
})
