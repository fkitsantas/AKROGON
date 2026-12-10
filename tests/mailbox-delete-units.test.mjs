// Deleting mail on the server (issue 86): which folder is Trash, what is done to one UID, when a UID still means the stored message; and the rules for attachments.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import './support/ts-hooks.mjs'
const { trashOf, removalFor, matchOf, lookup, MAX_DELETE_TRIES } = await import('../src/modules/mailbox/delete-plan.ts')
const { checkFile, cleanName, headerName, MAX_FILES, MAX_TOTAL } = await import('../src/modules/mailbox/attachment-rules.ts')
const { contentOf, hashOf } = await import('../src/modules/mailbox/draft-content.ts')

const caps = (...names) => new Set(names)
const refused = (work, code) => assert.throws(work, (e) => e.code === code)

test('the Trash folder is the one the server names, else a common name, else none', () => {
  assert.equal(trashOf([{ path: 'INBOX' }, { path: 'Papierkorb', specialUse: '\\Trash' }, { path: 'Trash' }]), 'Papierkorb', 'special-use wins')
  assert.equal(trashOf([{ path: 'INBOX' }, { path: 'Deleted Items' }]), 'Deleted Items')
  assert.equal(trashOf([{ path: 'INBOX' }, { path: 'Archive' }, { path: 'TrashCan' }]), null, 'nothing is made up')
  assert.equal(trashOf([]), null)
})

test('a message is moved to Trash, or expunged by UID; never by a plain EXPUNGE', () => {
  assert.deepEqual(removalFor('Trash', caps('MOVE')), { kind: 'move', to: 'Trash' })
  assert.deepEqual(removalFor('Trash', caps('UIDPLUS')), { kind: 'move', to: 'Trash' })
  assert.deepEqual(removalFor('Trash', caps()), { kind: 'refuse', code: 'NO_SAFE_DELETE' }, 'the move would fall back to a plain EXPUNGE')
  assert.deepEqual(removalFor(null, caps('UIDPLUS')), { kind: 'expunge' })
  assert.deepEqual(removalFor(null, caps('MOVE')), { kind: 'refuse', code: 'NO_SAFE_DELETE' }, 'no Trash and no UIDPLUS: nothing is done')
})

test('the UID is trusted only with the same UIDVALIDITY and the same Message-ID', () => {
  const stored = { uidValidity: 5, uid: 9, idHash: 'a' }
  assert.equal(matchOf(stored, { uidValidity: 5, found: { idHash: 'a' } }), 'same')
  assert.equal(matchOf(stored, { uidValidity: 6, found: { idHash: 'a' } }), 'later', 'the folder was rebuilt')
  assert.equal(matchOf({ ...stored, uid: null }, { uidValidity: 5, found: { idHash: 'a' } }), 'later', 'no UID known')
  assert.equal(matchOf({ ...stored, uidValidity: null }, { uidValidity: 5, found: { idHash: 'a' } }), 'later')
  assert.equal(matchOf(stored, { uidValidity: 5, found: { idHash: 'b' } }), 'other', 'another message has that UID now')
  assert.equal(matchOf(stored, { uidValidity: 5, found: null }), 'gone')
  assert.equal(MAX_DELETE_TRIES, 6)
})

const pdf = Buffer.from('%PDF-1.7\nx')
test('an attachment: type by extension and first bytes, size, count, name', () => {
  assert.deepEqual(checkFile('Minutes.PDF', pdf, []), { name: 'Minutes.PDF', type: 'application/pdf' })
  assert.deepEqual(checkFile('../../etc/Summons (1).pdf', pdf, []), { name: 'Summons (1).pdf', type: 'application/pdf' }, 'no folder')
  refused(() => checkFile('run.exe', Buffer.from('MZ'), []), 'BAD_TYPE')
  refused(() => checkFile('page.html', Buffer.from('<html>'), []), 'BAD_TYPE')
  refused(() => checkFile('noext', pdf, []), 'BAD_TYPE')
  refused(() => checkFile('fake.pdf', Buffer.from('<script>'), []), 'BAD_TYPE') // the bytes are not a PDF
  refused(() => checkFile('fake.docx', Buffer.from('%PDF-'), []), 'BAD_TYPE')
  assert.equal(checkFile('a.docx', Buffer.from([0x50, 0x4b, 3, 4, 0]), []).type.includes('wordprocessingml'), true)
  refused(() => checkFile('a.txt', Buffer.from([65, 0, 66]), []), 'BAD_TYPE')
  refused(() => checkFile('empty.pdf', Buffer.alloc(0), []), 'BAD_INPUT')
  refused(() => checkFile(null, pdf, []), 'BAD_INPUT')
  refused(() => checkFile('a.pdf', pdf, [{ size: MAX_TOTAL }]), 'TOO_BIG')
  refused(() => checkFile('a.pdf', pdf, Array.from({ length: MAX_FILES }, () => ({ size: 1 }))), 'TOO_MANY')
  assert.equal(cleanName('a‮b<>.pdf').name, 'ab.pdf', 'no control or markup characters')
  assert.equal(headerName('Ünï.pdf'), '_n_.pdf')
})

test('the approval hash covers the attachments', () => {
  const file = { id: '11111111-1111-4111-8111-111111111111', name: 'a.pdf', type: 'application/pdf', size: 10, sha256: 'a'.repeat(64) }
  const base = { to: 'a@example.org', subject: 's', body: 'b' }
  const [without, withFile, changed] = [contentOf(base, null), contentOf(base, null, [file]), contentOf(base, null, [{ ...file, sha256: 'b'.repeat(64) }])]
  const [h0, h1, h2] = [without, withFile, changed].map((c) => hashOf('m', c))
  assert.notEqual(h0, h1); assert.notEqual(h1, h2)
  assert.equal(hashOf('m', contentOf(base, null, [file])), h1, 'the same list, the same hash')
})

test('a lookup that fails is never taken for a message that is gone', async () => {
  assert.deepEqual(await lookup(async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) }), { kind: 'failed' })
  assert.deepEqual(await lookup(() => Promise.reject(new Error('timeout'))), { kind: 'failed' })
  assert.deepEqual(await lookup(async () => false), { kind: 'missing' }, 'the server answered: no such message')
  assert.deepEqual(await lookup(async () => undefined), { kind: 'missing' })
  assert.deepEqual(await lookup(async () => ({ envelope: {} })), { kind: 'found', value: { envelope: {} } })
})
