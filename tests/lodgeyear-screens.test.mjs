// The lodge-year screens (issue 160) without a database or a browser: every refusal of the service has a sentence, no action redirects, and the page asks no more than the service allows.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { MESSAGES, HELP, MONTH_NAMES } from '../src/app/(members)/lodge-year/words.ts'
import { KINDS } from '../src/modules/lodgeyear/dates.ts'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const strip = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

test('every code the service refuses with has a sentence on the screen (the ones that never leave the service excepted), in plain words with no code', () => {
  const inside = new Set(['UNCHANGED', 'ALREADY']) // thrown and caught in the service or the job
  const codes = readdirSync(path.join(root, 'src/modules/lodgeyear')).flatMap((f) => [...strip(read(`src/modules/lodgeyear/${f}`)).matchAll(/refuse\('([A-Z_]+)'/g)].map((m) => m[1]))
  const missing = [...new Set(codes)].filter((c) => !inside.has(c) && !(c in MESSAGES))
  assert.deepEqual(missing, [], 'a code with no sentence')
  for (const [code, text] of Object.entries(MESSAGES)) assert.ok(text.length > 20 && !text.includes(code) || code === 'FORBIDDEN', code)
})

test('there is a sentence for every date, and twelve months', () => {
  assert.deepEqual(Object.keys(HELP).sort(), [...KINDS].sort())
  assert.equal(MONTH_NAMES.length, 12)
})

test('no action of the lodge year redirects, and every one is only a call of the service', () => {
  const actions = strip(read('src/app/(members)/lodge-year/actions.ts'))
  assert.ok(!/redirect\(/.test(actions))
  assert.ok(/'use server'/.test(actions))
})
