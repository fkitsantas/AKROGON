import 'server-only'
import { randomBytes } from 'node:crypto'
import { probeDatabase, type Probe } from '../../platform/db/probe'
import { applyDatabaseChanges } from '../../platform/migration'
import { databaseUrl, ownAddress, writeFirstConfig } from '../../platform/setup'
import { requireSetup } from './access'

// What a person is told. Plain words, what to do next, never the driver's text and never a password.
export type Answer = { done?: boolean; error?: string; next?: string; values?: Record<string, string> }
const WHY: Record<Extract<Probe, { ok: false }>['reason'], string> = {
  password: 'The database refused this user name or password. In cPanel, open MySQL Databases and check both. Make sure the user has been added to the database with all privileges. Then type the password again.',
  database: 'There is no database with that name. In cPanel, open MySQL Databases: the full name usually begins with your account name and an underscore.',
  unreachable: 'Akrogon could not reach the database server. Check the server name and the port. On most hosts the server name is localhost.',
  slow: 'The database server did not answer in time. Check the server name and the port, then try again.',
  old: 'This database server is too old. Akrogon needs MariaDB 10.11, MySQL 8.4 or PostgreSQL 17, or newer. Ask your hosting company for a newer one.',
  taken: 'This database already holds tables that Akrogon needs. Akrogon will not set itself up beside another program. In cPanel, make a new, empty database for Akrogon and use that.',
  failed: 'Akrogon could not use this database. Check each detail again.',
}

// Step: the web address and the database. The address is the one this request came to; the database is tried before anything is written.
export async function saveDatabase(form: FormData, host: string | null, forwarded: string | null): Promise<Answer> {
  await requireSetup(['config'])
  const text = (name: string) => String(form.get(name) ?? '')
  const address = ownAddress(host, forwarded)
  if (!address || text('address').trim().toLowerCase() !== address) return { error: "The web address must be the one in your browser's address bar now. Go back one step and confirm it again." }
  const { password, ...shown } = { server: text('server'), host: text('host'), port: text('port'), name: text('dbname'), user: text('user'), password: text('password') }
  const built = databaseUrl({ ...shown, password })
  if ('error' in built) return { error: built.error, values: { ...shown, dbname: shown.name } }
  const probe = await probeDatabase(built.server, built.url)
  if (!probe.ok) return { error: WHY[probe.reason], values: { ...shown, dbname: shown.name } }
  // Written once, whole, and never over a file that is there: of two people at once, one wins.
  const written = writeFirstConfig({
    pilotSecret: randomBytes(32).toString('hex'), tickSecret: randomBytes(32).toString('hex'), hosts: [address], database: { server: probe.flavour, url: built.url },
  })
  return written === 'exists' ? { error: 'Somebody else saved the settings a moment ago. Reload this page to see where setup stands.' } : { done: true }
}

// Step: the tables. Only while the database has none of Akrogon's, so nothing is ever applied over existing records.
export async function createTables(): Promise<Answer> {
  await requireSetup(['tables'])
  try { await applyDatabaseChanges(); return { done: true } } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    console.error('Creating the tables failed:', /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : (error as Error).name)
    if (code === 'BUSY' || code === 'MIGRATION_IN_PROGRESS') return { error: 'Another run is using the database. Wait a minute and press the button again.' }
    if (code === 'TABLE_EXISTS') return { error: 'The database already holds a table that Akrogon needs. Make a new, empty database for Akrogon in cPanel and set up again.' }
    return { error: 'The tables could not be made, and the database may be partly changed. Open the page /maintenance on this website. It asks for the maintenance code, which is in the file maintenance-code.txt in the shared folder. There you can remove what was made and start again.' }
  }
}
