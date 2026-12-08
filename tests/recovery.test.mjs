// Every code the restore can end with has a plain-English message, so that no one is shown "That did not work" for a known reason.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const messages = read('app/maintenance/messages.ts')
const has = (code) => new RegExp(`^\\s+${code}:`, 'm').test(messages)

test('every engine code has a message of its own', () => {
  const codes = [...read('platform/restore.ts').match(/export const CODES = new Set\(\[([^\]]*)\]/)[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])
  assert.ok(codes.length >= 11)
  for (const code of codes) assert.ok(has(code), `no message for ${code}`)
})

test('every code the restore itself throws has a message', () => {
  const own = new Set([...read('platform/recovery.ts').matchAll(/fail\('([A-Z_]+)'\)/g)].map((m) => m[1]))
  for (const code of ['BAD_CONFIRM', ...own]) assert.ok(has(code), `no message for ${code}`)
})
