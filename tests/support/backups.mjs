// Helpers for the backup tests: a direct database connection, the page and its action, and a reader that does not share code with the app.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import mysql from 'mysql2/promise'
import pg from 'pg'
import { secret } from './app.mjs'

export const auth = { 'x-akrogon-pilot': secret }
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export const backupsFolder = (app) => path.join(app.shared, 'backups')

export async function connect({ server, url }) {
  if (server === 'postgres') {
    const client = new pg.Client(url); await client.connect()
    return { postgres: true, query: async (text, values = []) => (await client.query(text, values)).rows, end: () => client.end() }
  }
  const client = await mysql.createConnection(url)
  return { postgres: false, query: async (text, values = []) => (await client.query(text, values))[0], end: () => client.end() }
}

// The lock a running backup or migration holds, and the connection holding it.
export async function lockHolder(db) {
  if (db.postgres) return (await db.query('select pid from pg_locks where locktype = $1 and objid = 4711001 and granted', ['advisory']))[0]?.pid
  return (await db.query("select is_used_lock(left(concat('akrogon:', database()), 64)) as id"))[0].id ?? undefined
}
export async function waitForBackup(db) {
  for (let i = 0; i < 400; i++) { if (await lockHolder(db)) return; await sleep(10) }
  throw new Error('No backup started')
}
export async function killBackup(db) {
  const id = await lockHolder(db)
  await (db.postgres ? db.query('select pg_terminate_backend($1)', [id]) : db.query(`kill ${Number(id)}`))
}

// What a browser does when it presses the button: find the action on the page and call it.
export async function backupAction(app, headers = auth) {
  const html = (await app.request('GET', '/backups', auth)).text
  const id = html.match(/&quot;id&quot;:&quot;([0-9a-f]+)&quot;/)?.[1]
  if (!id) throw new Error('Backup action not found. ' + app.log())
  return app.request('POST', '/backups', { ...headers, origin: 'http://lodge.test', 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' }, '[{}]')
}
// The raw bytes of a download: app.request decodes text, which would damage a gzip file.
export const download = (app, name) => new Promise((resolve, reject) => {
  http.get({ socketPath: path.join(app.base, 's'), path: `/api/backups/${name}`, headers: { host: 'lodge.test', ...auth } }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
  }).on('error', reject)
})
export async function listed(app) {
  const html = (await app.request('GET', '/backups', auth)).text
  return [...html.matchAll(/data-file="([^"]+)" data-state="(\w+)"/g)].map(([, name, state]) => ({ name, state }))
}

// Reads a backup using only the documented format.
export function readBackup(file) {
  const text = gunzipSync(readFileSync(file)).toString('utf8')
  const lines = text.split('\n')
  assert(lines.pop() === '', 'ends with a newline')
  const trailer = JSON.parse(lines.pop()).trailer
  const tables = {}
  let current
  for (const line of lines.slice(1)) {
    const value = JSON.parse(line)
    if (Array.isArray(value)) current.rows.push(value)
    else current = tables[value.table] = { columns: value.columns, rows: [] }
  }
  const before = lines.map((line) => line + '\n').join('')
  return { header: JSON.parse(lines[0]), tables, trailer, hashMatches: createHash('sha256').update(before).digest('hex') === trailer.sha256 }
}
function assert(ok, message) { if (!ok) throw new Error(message) }
export const row = (table, id) => {
  const names = table.columns.map((c) => c.name)
  const found = table.rows.find((r) => r[names.indexOf('id')] === id)
  return found && Object.fromEntries(names.map((n, i) => [n, found[i]]))
}
