// The small PDF writer (src/platform/pdf.ts): a whole file with right offsets, wrapping, pages, tables, every alphabet printed with the embedded font, and the text read back out of the file.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'

const root = path.resolve(import.meta.dirname, '..')
const make = (doc) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `import { makePdf } from './src/platform/pdf.ts'; process.stdout.write(makePdf(JSON.parse(process.argv[1])).toString('base64'))`, JSON.stringify(doc)], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  assert.equal(done.status, 0, done.stderr)
  return Buffer.from(done.stdout, 'base64')
}
const text = (b) => b.toString('latin1')
const object = (pdf, n) => { const m = pdf.match(new RegExp(`\\n${n} 0 obj\\n([^]*?)\\nendobj`)); return m?.[1] }
// What a reader would extract: the glyph numbers of each Tj, looked up in the ToUnicode map of the font in use (F1: object 5, F2: object 11).
function extract(buffer) {
  const pdf = text(buffer), out = []
  const maps = [5, 11].map((n) => { const body = object(pdf, n), data = body.slice(body.indexOf('stream\n') + 7, body.lastIndexOf('\nendstream')); return new Map([...data.matchAll(/<([0-9a-f]{4})> <([0-9a-f]+)>/g)].map(([, g, u]) => [g, String.fromCodePoint(...(u.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)).reduce((acc, v, i, all) => { if (v >= 0xd800 && v < 0xdc00) acc.push(0x10000 + ((v - 0xd800) << 10) + (all[i + 1] - 0xdc00)); else if (!(v >= 0xdc00 && v < 0xe000)) acc.push(v); return acc }, []))])) })
  for (const [, face, hex] of pdf.matchAll(/\/F([12]) [\d.]+ Tf [\d.]+ [\d.]+ Td <([0-9a-f]*)> Tj/g)) out.push((hex.match(/.{4}/g) ?? []).map((g) => maps[face - 1].get(g) ?? '�').join(''))
  return out.join('\n')
}

test('a document is a whole PDF: header, trailer and every cross-reference offset points at its object', () => {
  const pdf = text(make({ title: 'Minutes', blocks: [{ heading: 'Opening' }, { paragraph: 'The lodge was opened.' }] }))
  assert.ok(pdf.startsWith('%PDF-1.5\n') && pdf.endsWith('%%EOF\n'))
  const table = pdf.slice(pdf.indexOf('xref\n') + 5).split('\n').slice(1).filter((l) => / n $/.test(l))
  assert.ok(table.length >= 16)
  table.forEach((l, i) => assert.ok(pdf.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`))
  assert.equal(Number(pdf.match(/startxref\n(\d+)/)[1]), pdf.indexOf('xref\n'))
})
test('the fonts are embedded as TrueType, Identity-H, with a ToUnicode map and widths, and what is embedded is the font in third-party', () => {
  const buffer = make({ title: 'T', blocks: [{ paragraph: 'Hello' }] }), pdf = text(buffer)
  assert.match(pdf, /\/Subtype \/Type0 \/BaseFont \/AKROGON\+SansRegular \/Encoding \/Identity-H/)
  assert.match(pdf, /\/Subtype \/CIDFontType2[^]*\/CIDToGIDMap \/Identity \/W \[/)
  const regular = readFileSync(path.join(root, 'third-party/fonts/akrogon-sans-regular.ttf'))
  const m = object(pdf, 7), start = pdf.indexOf('stream\n', pdf.indexOf('\n7 0 obj')) + 7, length = Number(m.match(/\/Length (\d+)/)[1])
  assert.ok(inflateSync(buffer.subarray(start, start + length)).equals(regular))
  assert.ok(regular.length < 200 * 1024 && readFileSync(path.join(root, 'third-party/fonts/akrogon-sans-bold.ttf')).length < 200 * 1024)
  assert.match(readFileSync(path.join(root, 'third-party/fonts/OFL-LICENSE.txt'), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/)
})
test('the generated font data is the font files of third-party', async () => {
  const data = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `import { REGULAR, BOLD } from './src/platform/pdf-font-data.ts'; console.log(JSON.stringify([REGULAR, BOLD]))`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  const [regular, bold] = JSON.parse(data.stdout)
  assert.equal(regular, readFileSync(path.join(root, 'third-party/fonts/akrogon-sans-regular.ttf')).toString('base64'))
  assert.equal(bold, readFileSync(path.join(root, 'third-party/fonts/akrogon-sans-bold.ttf')).toString('base64'))
})
test('Greek, Cyrillic, Polish, accents and punctuation are printed and extract back as they were written', () => {
  const lines = ['Κιτσάντας Φώτιος', 'Протокол заседания Москва', 'Zażółć gęślą jaźń, Łódź ł', 'Café señor Ångström naïve – “quoted” ‘x’ … € ½', 'ΑΒΓΔ αβγδ ЖЩЯ жщя ĄĆĘŁŃÓŚŹŻ']
  const back = extract(make({ title: 'Κιτσάντας', blocks: [{ heading: 'Ł Ж' }, ...lines.map((paragraph) => ({ paragraph })), { table: { head: ['Όνομα'], rows: [['Łukasz Иван']] } }] }))
  for (const line of ['Κιτσάντας', 'Ł Ж', ...lines, 'Όνομα', 'Łukasz Иван']) assert.ok(back.split('\n').includes(line), line)
  assert.ok(!back.includes('?'), 'nothing fell back to a question mark')
})
test('a character no font has prints as ? and never breaks the file; controls and an empty text are safe', () => {
  const back = extract(make({ title: '', blocks: [{ paragraph: 'a \u{1F600} b\u0007c' }, { paragraph: '' }] }))
  assert.equal(back, 'a ? b c')
  assert.match(text(make({ title: '', blocks: [] })), /\/Count 1 /)
})
test('long text is wrapped and flows onto more pages; a table prints its head and rows; a word longer than a line is cut', () => {
  const many = text(make({ title: 'T', blocks: Array.from({ length: 80 }, (_, i) => ({ paragraph: `Paragraph ${i} ` + 'word '.repeat(60) })) }))
  assert.ok(Number(many.match(/\/Count (\d+)/)[1]) > 3)
  const back = extract(make({ title: 'T', blocks: [{ table: { head: ['Name', 'Office'], rows: [['A. Brother', 'Secretary'], ['x'.repeat(300)], []] } }] }))
  assert.ok(back.includes('Name') && back.includes('Secretary'))
  assert.ok(back.split('\n').filter((l) => /^x+$/.test(l)).length >= 2, 'the long word is cut over lines')
})
