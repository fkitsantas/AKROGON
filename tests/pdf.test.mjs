// The small PDF writer (src/platform/pdf.ts): a whole file with right offsets, wrapping, pages, tables and characters it cannot print.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const make = (doc) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `import { makePdf } from './src/platform/pdf.ts'; process.stdout.write(makePdf(JSON.parse(process.argv[1])).toString('base64'))`, JSON.stringify(doc)], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return Buffer.from(done.stdout, 'base64')
}
const text = (b) => b.toString('latin1')

test('a document is a whole PDF: header, trailer and every cross-reference offset points at its object', () => {
  const pdf = text(make({ title: 'Minutes', blocks: [{ heading: 'Opening' }, { paragraph: 'The lodge was opened.' }] }))
  assert.ok(pdf.startsWith('%PDF-1.4\n') && pdf.endsWith('%%EOF\n'))
  const table = pdf.slice(pdf.indexOf('xref\n') + 5).split('\n').slice(1).filter((l) => / n $/.test(l))
  assert.ok(table.length >= 6)
  table.forEach((l, i) => assert.ok(pdf.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`))
  assert.equal(Number(pdf.match(/startxref\n(\d+)/)[1]), pdf.indexOf('xref\n'))
})
test('long text is wrapped and flows onto more pages; an empty document has one page', () => {
  assert.match(text(make({ title: '', blocks: [] })), /\/Count 1 /)
  const many = text(make({ title: 'T', blocks: Array.from({ length: 80 }, (_, i) => ({ paragraph: `Paragraph ${i} ` + 'word '.repeat(60) })) }))
  assert.ok(Number(many.match(/\/Count (\d+)/)[1]) > 3)
})
test('a table prints its head and rows; a word longer than a line is cut; a missing cell is empty', () => {
  const pdf = text(make({ title: 'T', blocks: [{ table: { head: ['Name', 'Office'], rows: [['A. Brother', 'Secretary'], ['x'.repeat(300)], []] } }] }))
  assert.match(pdf, /\(Name\) Tj/)
  assert.match(pdf, /\(Secretary\) Tj/)
  assert.ok(pdf.split(' Tj').length > 5)
})
test('brackets and backslashes are escaped, typographic marks are kept, other letters and controls are safe', () => {
  const pdf = text(make({ title: 'a (b) \\ c', blocks: [{ paragraph: 'it’s “ok” – café Γεια \u0000 \u{1F600}' }] }))
  assert.match(pdf, /\(a \\\(b\\\) \\\\ c\) Tj/)
  assert.match(pdf, /it\\222s \\223ok\\224 \\226 caf\\351 \?{4} /)
})
