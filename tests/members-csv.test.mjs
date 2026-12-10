// The CSV reader and writer of the member import and export (#144): pure code, runs the source as it is.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cell, parseCsv, toCsv } from '../src/modules/members/csv.ts'

test('reads commas, semicolons and tabs, quotes, doubled quotes, line breaks in cells, a byte-order mark and CRLF', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n1,"x, ""y"""\r\n'), [['a', 'b'], ['1', 'x, "y"']])
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']])
  assert.deepEqual(parseCsv('a\tb\n1\t2\n'), [['a', 'b'], ['1', '2']])
  assert.deepEqual(parseCsv('a,b\n"one\ntwo",3'), [['a', 'b'], ['one\ntwo', '3']])
  assert.deepEqual(parseCsv('a,b\n\n,\n1,2\n'), [['a', 'b'], ['1', '2']], 'empty lines are skipped')
  assert.deepEqual(parseCsv(''), [])
  assert.deepEqual(parseCsv('"a;b",c;d'), [['a;b', 'c;d']], 'the separator is found outside quotes: a comma here')
})
test('an unclosed quote is refused', () => assert.throws(() => parseCsv('a,"b\n1,2'), { code: 'BAD_FILE' }))
test('a cell that a spreadsheet would run as a formula is made text, and quoting is right', () => {
  for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) assert.ok(cell(bad).replace(/^"/, '').startsWith("'"), JSON.stringify(bad))
  assert.equal(cell('Ann'), 'Ann')
  assert.equal(cell(null), '')
  assert.equal(cell('a "b", c'), '"a ""b"", c"')
  assert.equal(cell('Ünï 🙂'), 'Ünï 🙂')
  assert.equal(toCsv([['a', '=x'], [1, null]]), "a,'=x\r\n1,\r\n")
})
test('what is written is read back as it was (apart from the apostrophe)', () => {
  const rows = [['n', 'q'], ['Smith, "Ann"', 'line\nbreak'], ['x', '']]
  assert.deepEqual(parseCsv(toCsv(rows)), rows)
})
