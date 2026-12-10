// The pure rules of the door sheet (src/modules/meetings/door-rules.ts) and its PDF. No database, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doorDocument, doorSheet } from '../src/modules/meetings/door-rules.ts'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const input = (over = {}) => ({
  title: 'Regular meeting', when: '1 October 2031, 19:00', place: 'Masonic Hall', diningOffered: true, sent: true,
  replies: [
    { name: 'Bro. Zed', attending: 'yes', dining: true, guests: 1, guestNote: 'Bro. Guest' },
    { name: 'Bro. Abel', attending: 'yes', dining: false, guests: 0, guestNote: null },
    { name: 'Bro. Mo', attending: 'no', dining: null, guests: 0, guestNote: null },
  ],
  noReply: ['W.Bro. Yarrow', 'Bro. Cade'], visitors: [{ name: 'Bro. Visitor', lodge: 'Lodge of Light No. 1' }], ...over,
})

test('the sheet lists who is coming A to Z, the apologies, who has not replied, and counts guests and dinners', () => {
  const s = doorSheet(input())
  assert.deepEqual(s.expected.map((r) => r.name), ['Bro. Abel', 'Bro. Zed'])
  assert.deepEqual(s.apologies, ['Bro. Mo'])
  assert.deepEqual(s.noReply, ['Bro. Cade', 'W.Bro. Yarrow'])
  assert.equal(s.guests, 1); assert.equal(s.dining, 2, 'one member and his guest')
})

test('an empty meeting gives an empty sheet and no numbers are invented', () => {
  const s = doorSheet(input({ replies: [], noReply: [], visitors: [], sent: false }))
  assert.deepEqual([s.expected, s.apologies, s.noReply, s.visitors, s.guests, s.dining], [[], [], [], [], 0, 0])
  assert.ok(doorDocument(s, 'now').blocks.some((b) => 'paragraph' in b && b.paragraph.includes('not been sent')))
})

test('the document has the names, the visitor and the guest, and nothing else: no field for an address or a price exists', () => {
  const doc = doorDocument(doorSheet(input()), '1 October 2031, 18:00')
  const all = JSON.stringify(doc)
  for (const word of ['Bro. Abel', 'Bro. Zed', 'Bro. Guest', 'Bro. Visitor', 'Lodge of Light No. 1', 'Masonic Hall']) assert.ok(all.includes(word), word)
  assert.ok(!all.includes('@'))
  assert.ok(doorDocument(doorSheet(input({ diningOffered: false })), 'now').blocks.every((b) => !('table' in b) || !b.table.head?.includes('Dining')), 'no dinner column when none is offered')
})

test('hostile and accented names make a whole PDF', () => {
  const s = doorSheet(input({ replies: [{ name: 'Br. Ωmega <script>"\'; drop table', attending: 'yes', dining: null, guests: 0, guestNote: 'Zoë 🙂' }] }))
  const root = path.resolve(import.meta.dirname, '..')
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `import { makePdf } from './src/platform/pdf.ts'; process.stdout.write(makePdf(JSON.parse(process.argv[1])).toString('base64'))`, JSON.stringify(doorDocument(s, 'now'))], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  assert.equal(done.status, 0, done.stderr)
  const pdf = Buffer.from(done.stdout, 'base64')
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-')
  assert.ok(pdf.toString('latin1').trimEnd().endsWith('%%EOF'))
})
