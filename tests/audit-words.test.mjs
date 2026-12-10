// The history says what happened in words (no database, no browser): every action the modules write has a sentence, and a person never has to read a code.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const root = new URL('..', import.meta.url).pathname
const files = (dir) => readdirSync(dir).flatMap((name) => { const p = path.join(dir, name); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : [] })
const words = readFileSync(path.join(root, 'src/app/(members)/audit/words.ts'), 'utf8')
const known = new Set([...words.matchAll(/^\s*'([a-z.]+)': /gm)].map((m) => m[1]))

test('every action that the modules write to the history has a sentence', () => {
  const written = new Set()
  for (const file of files(path.join(root, 'src/modules'))) for (const m of readFileSync(file, 'utf8').matchAll(/(?:action:|entry\(|transferEntry\(|Entry\()\s*'((?:auth|backup|body|database|file|handover|lodge|mailbox|member|office|setup|task|transfer|update)\.[a-z.]+)'/g)) written.add(m[1])
  for (const m of readFileSync(path.join(root, 'src/modules/handover/service.ts'), 'utf8').matchAll(/'(handover\.item\.[a-z]+)'/g)) written.add(m[1])
  assert.ok(written.size > 30, `the search found the actions (${written.size})`)
  assert.deepEqual([...written].filter((a) => !known.has(a)).sort(), [])
})

test('the page puts the code in a fold and the sentence first, and filters on the server with no value of the person in a query', () => {
  const page = readFileSync(path.join(root, 'src/app/(members)/audit/page.tsx'), 'utf8')
  assert.match(page, /Technical detail/)
  assert.match(page, /method="get"/)
  const service = readFileSync(path.join(root, 'src/modules/audit/service.ts'), 'utf8')
  assert.match(service, /KINDS\[filter\.kind\]\.prefixes/, 'a kind is looked up in a fixed list')
  assert.match(service, /replace\(\/\[\\\\%_\]\/g/, 'a typed word has its wildcards taken out')
  assert.doesNotMatch(service.slice(service.indexOf('export async function historyPage')), /subjectOfficeId/, 'a copy whose offices change is still waiting has no such column')
  assert.match(service.slice(service.indexOf('export async function historyPage')), /requirePermission\('audit\.view', body\)/)
})

test('Home reads only through services that check, never opens the offices tables to show the Administrator rows', () => {
  const checks = readFileSync(path.join(root, 'src/app/(members)/home/checks.ts'), 'utf8')
  assert.doesNotMatch(checks, /officesHeld|entityManager/)
  const page = readFileSync(path.join(root, 'src/app/(members)/home/page.tsx'), 'utf8')
  assert.doesNotMatch(page, /entityManager|from '\.\.\/\.\.\/platform\/(?!zone|readiness)/, 'no direct reading of the database')
  assert.match(page, /Nothing needs doing/)
})
