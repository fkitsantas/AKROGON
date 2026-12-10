// Helpers for the backup tests: a direct database connection, the page and its action, and a reader that does not share code with the app.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import mysql from 'mysql2/promise'
import pg from 'pg'
import { secret } from './app.mjs'

/** The pilot header the tests send in place of a signed-in person. */
export const auth = { 'x-akrogon-pilot': secret }
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Where the app keeps its backup files. */
export const backupsFolder = (app) => path.join(app.shared, 'backups')

/** A direct connection to a test database, with one query() that takes the same text on every server family. Close it with end(). */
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
  if (db.postgres) return (await db.query('select pid from pg_locks where locktype = $1 and objid = 4711001 and granted and database = (select oid from pg_database where datname = current_database())', ['advisory']))[0]?.pid
  return (await db.query("select is_used_lock(left(concat('akrogon:', database()), 64)) as id"))[0].id ?? undefined
}
// A backup is under way when its temporary file has data in it. This is observable, unlike a guess at how long it takes.
export async function waitForData(folder) {
  for (let i = 0; i < 1000; i++) {
    const found = existsSync(folder) && readdirSync(folder).find((f) => f.endsWith('.tmp') && statSync(path.join(folder, f)).size > 0)
    if (found) return
    await sleep(5)
  }
  throw new Error('No backup is being written')
}
// Changes text in the built server of a copied app, as the launcher tests do. Fails if the text is not there, so a change in the build is noticed.
export function patchServer(home, replacements) {
  const files = readdirSync(path.join(home, 'releases'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.js') && f.parentPath.includes('.next/server'))
  for (const [from, to] of replacements) {
    let found = 0
    for (const f of files) {
      const file = path.join(f.parentPath, f.name), text = readFileSync(file, 'utf8')
      if (text.includes(from)) { writeFileSync(file, text.replaceAll(from, to)); found++ }
    }
    if (!found) throw new Error(`${from} is not in the built server`)
  }
}
/** Ends the connection that holds the backup lock, as a crash or a dropped network would. Does nothing if the backup has already ended. */
export async function killBackup(db) {
  const id = await lockHolder(db)
  if (id === undefined) return // it ended between the question and the kill
  await (db.postgres ? db.query('select pg_terminate_backend($1)', [id]) : db.query(`kill ${Number(id)}`))
}

// What a browser does when it presses the button: find the action on the page and call it.
export async function backupAction(app, headers = auth, origin = 'http://lodge.test') {
  const html = (await app.request('GET', '/backups', auth)).text
  const id = html.match(/&quot;id&quot;:&quot;([0-9a-f]+)&quot;/)?.[1]
  if (!id) throw new Error('Backup action not found. ' + app.log())
  return app.request('POST', '/backups', { ...headers, origin, 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' }, '[{}]')
}
// The raw bytes of a download: app.request decodes text, which would damage a gzip file.
export const download = (app, name) => new Promise((resolve, reject) => {
  http.get({ agent: false, socketPath: path.join(app.base, 's'), path: `/api/backups/${name}`, headers: { host: 'lodge.test', ...auth } }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
  }).on('error', reject)
})
/** The names of the backup files the Backups page lists. */
export async function listed(app) {
  const html = (await app.request('GET', '/backups', auth)).text
  return [...html.matchAll(/data-file="([^"]+)"/g)].map((m) => m[1])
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
// Local on purpose: this reader shares no code with the app, not even assertions.
function assert(ok, message) { if (!ok) throw new Error(message) }
/** One row of a table read by readBackup(), as an object by column name, found by its id. */
export const row = (table, id) => {
  const names = table.columns.map((c) => c.name)
  const found = table.rows.find((r) => r[names.indexOf('id')] === id)
  return found && Object.fromEntries(names.map((n, i) => [n, found[i]]))
}
