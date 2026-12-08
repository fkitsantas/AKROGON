import 'server-only'
import { randomBytes } from 'node:crypto'
import { probeDatabase, type Probe } from '../../platform/db/probe'
import { sendWith } from '../../platform/mail'
import { applyDatabaseChanges } from '../../platform/migration'
import { changeConfig, databaseUrl, ownAddress, writeFirstConfig } from '../../platform/setup'
import { normaliseEmail } from '../auth/service'
import { requireSetup, setupCookieValid } from './access'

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
const MOVED: Answer = { error: 'Somebody else saved the settings a moment ago. Reload this page to see where setup stands.' }
// Someone with the code who arrives after another person has saved is told so; anyone without the code is refused.
async function stillAtConfig(): Promise<boolean> {
  try { await requireSetup(['config']); return true } catch (error) {
    if (!(await setupCookieValid())) throw error
    return false
  }
}
export async function saveDatabase(form: FormData, host: string | null, forwarded: string | null): Promise<Answer> {
  if (!(await stillAtConfig())) return MOVED
  const text = (name: string) => String(form.get(name) ?? '')
  const address = ownAddress(host, forwarded)
  if (!address || text('address').trim().toLowerCase() !== address) return { error: "The web address must be the one in your browser's address bar now. Go back one step and confirm it again." }
  const { password, ...shown } = { server: text('server'), host: text('host'), port: text('port'), name: text('dbname'), user: text('user'), password: text('password') }
  const built = databaseUrl({ ...shown, password })
  if ('error' in built) return { error: built.error, values: { ...shown, dbname: shown.name } }
  const probe = await probeDatabase(built.server, built.url)
  if (!probe.ok) return { error: WHY[probe.reason], values: { ...shown, dbname: shown.name } }
  // Written once, whole, and never over a file that is there: of two people at once, one wins.
  if (!(await stillAtConfig())) return MOVED // the connection test may have been slow: ask again just before the write
  const written = writeFirstConfig({
    pilotSecret: randomBytes(32).toString('hex'), tickSecret: randomBytes(32).toString('hex'), hosts: [address], database: { server: probe.flavour, url: built.url },
  })
  return written === 'exists' ? MOVED : { done: true }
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

// Step: email. The settings are tried with a real message before they are kept, and the answer says what to change, never the mail
// server's own words (they can hold the address of the account). Kept in config.json with every other key left as it was.
const MAIL_WHY: Record<string, string> = {
  EAUTH: 'The mail server refused the user name or password. Check both in cPanel, under Email Accounts, and type the password again.',
  ECONNECTION: 'Akrogon could not reach the mail server. Check the server name and the port. For cPanel mail, use the server name shown under Email Accounts, Connect Devices, and port 465 or 587.',
  ESOCKET: 'The secure connection to the mail server failed. The server must offer TLS with a valid certificate. Use the server name that is on its certificate.',
  ETIMEDOUT: 'The mail server did not answer in time. Check the server name and the port.',
  EDNS: 'The mail server name was not found. Check how it is spelled.',
  EENVELOPE: 'The mail server did not accept one of the addresses. Check both.',
  EMESSAGE: 'The mail server did not accept the message. Check that the From address belongs to this account.',
}
// nodemailer calls a refused connection and a rejected certificate by the same code, so the words of the error tell them apart. They are read, never shown.
function mailReason(error: unknown): string {
  const { code = '', message = '' } = error as { code?: string; message?: string }
  if (code === 'ESOCKET' && !/certificate|TLS|SSL|altnames|handshake|protocol|STARTTLS/i.test(message)) return 'ECONNECTION' // a refused connection has no message of its own
  return code
}
export async function saveEmail(form: FormData): Promise<Answer> {
  await requireSetup(['administrator'])
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const shown = { host: text('host'), port: text('port'), user: text('user'), from: text('from'), to: text('to') }
  const port = Number(shown.port || 587)
  const from = normaliseEmail(shown.from), to = normaliseEmail(shown.to)
  const password = String(form.get('password') ?? '')
  const bad = (error: string): Answer => ({ error, values: shown })
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(shown.host)) return bad('The mail server name is not valid. It looks like mail.example.org.')
  if (!Number.isInteger(port) || port < 1 || port > 65535) return bad('The port must be a number from 1 to 65535. It is usually 465 or 587.')
  if (!shown.user || shown.user.length > 120 || /\p{Cc}/u.test(shown.user) || password.length > 200 || /\p{Cc}/u.test(password)) return bad('Enter the user name and the password of the mail account.')
  if (!from) return bad('The address the messages come from must be one plain email address.')
  if (!to) return bad('The address the test message goes to must be one plain email address.')
  const smtp = { host: shown.host.toLowerCase(), port, user: shown.user, password, from }
  let timer: NodeJS.Timeout | undefined
  try {
    const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('slow'), { code: 'ETIMEDOUT' })), 45_000) })
    await Promise.race([sendWith(smtp, to, 'Akrogon test message', 'This is a test from Akrogon. If you can read it, Akrogon can send email, and sign-in codes will reach you.\n'), limit])
  } catch (error) {
    clearTimeout(timer)
    const code = mailReason(error)
    console.error('The test message failed:', MAIL_WHY[code] ? code : (error as Error).name)
    return bad(`${MAIL_WHY[code] ?? 'The test message could not be sent. Check each detail again.'} Nothing was saved.`)
  }
  clearTimeout(timer)
  // The wait above may have been long: setup may have closed meanwhile (the Administrator was made in another tab). Ask again, with nothing slow before the write.
  await requireSetup(['administrator'])
  changeConfig((raw) => { raw.smtp = { ...smtp, testRecipient: to } })
  return { done: true }
}
