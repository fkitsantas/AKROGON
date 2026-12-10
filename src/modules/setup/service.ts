import 'server-only'
import { randomBytes } from 'node:crypto'
import { changedByOther } from '../../platform/db'
import { probeDatabase, type Probe } from '../../platform/db/probe'
import { sendWith } from '../../platform/mail'
import { applyDatabaseChanges } from '../../platform/migration'
import { changeConfig, databaseUrl, ownAddress, withTwin, writeFirstConfig } from '../../platform/setup'
import { audited } from '../audit/service'
import { normaliseEmail } from '../auth/service'
import { LodgeSettings } from '../lodge/entities'
import { InstallationSettings } from '../lodge/installation'
import { joinStyles, validateBodyNames } from '../lodge/schemas'
import { slotOf } from '../offices/bodies'
import { setupActor } from '../offices/guard'
import { BODIES } from '../offices/permissions'
import { requireSetup, setupCookieValid } from './access'
import { stage } from './stage'

// What a person is told. Plain words, what to do next, never the driver's text and never a password.
export type Answer = { done?: boolean; sent?: string; error?: string; field?: string; link?: { href: string; text: string }; next?: string; values?: Record<string, string> }
const WHY: Record<Extract<Probe, { ok: false }>['reason'], string> = {
  password: 'The database refused this user name or password. In cPanel, open MySQL Databases and check both. Make sure the user has been added to the database with all privileges. Then type the password again.',
  database: 'There is no database with that name. In cPanel, open MySQL Databases: the full name usually begins with your account name and an underscore.',
  unreachable: 'Akrogon could not reach the database server. Check the server name and the port. On most hosts the server name is localhost.',
  slow: 'The database server did not answer in time. Check the server name and the port, then try again.',
  old: 'This database server is too old. Akrogon needs MariaDB 10.11, MySQL 8.4 or PostgreSQL 17, or newer. Ask your hosting company for a newer one.',
  taken: 'This database already holds tables that Akrogon needs. Akrogon will not set itself up beside another program. In cPanel, make a new, empty database for Akrogon and use that.',
  failed: 'Akrogon could not use this database. Check each detail again.',
}

const FIELD: Partial<Record<Extract<Probe, { ok: false }>['reason'], string>> = { password: 'password', database: 'dbname', unreachable: 'host', slow: 'host' }
// Step: the web address and the database. The address is the one this request came to; the database is tried before anything is written.
const MOVED: Answer = { error: 'Somebody else saved the settings a moment ago.', link: { href: '/setup', text: 'Reload this page to see where setup stands' } }
// Someone with the code who arrives after another person has saved is told so; anyone without the code is refused.
async function stillAtConfig(): Promise<boolean> {
  try { await requireSetup(['config']); return true } catch (error) {
    if (!(await setupCookieValid())) throw error
    return false
  }
}
/**
 * Setup step: tests the database, then writes the first config.json once. Needs the setup cookie at stage config. Returns MOVED text when someone else saved first.
 */
export async function saveDatabase(form: FormData, host: string | null, forwarded: string | null, proxied: boolean): Promise<Answer> {
  if (!(await stillAtConfig())) return MOVED
  const text = (name: string) => String(form.get(name) ?? '')
  const address = ownAddress(host, forwarded, proxied)
  if (!address || text('address').trim().toLowerCase() !== address) return { error: "The web address must be the one in your browser's address bar now. Go back one step and confirm it again.", link: { href: '/setup?step=address', text: 'Go back to the web address' } }
  const { password, ...shown } = { server: text('server'), host: text('host'), port: text('port'), name: text('dbname'), user: text('user'), password: text('password') }
  const built = databaseUrl({ ...shown, password })
  if ('error' in built) return { error: built.error, field: built.field, values: { ...shown, dbname: shown.name } }
  const probe = await probeDatabase(built.server, built.url)
  if (!probe.ok) return { error: WHY[probe.reason], field: FIELD[probe.reason], values: { ...shown, dbname: shown.name } }
  // Written once, whole, and never over a file that is there: of two people at once, one wins.
  if (!(await stillAtConfig())) return MOVED // the connection test may have been slow: ask again just before the write
  const written = writeFirstConfig({
    pilotSecret: randomBytes(32).toString('hex'), tickSecret: randomBytes(32).toString('hex'), hosts: withTwin(address), database: { server: probe.flavour, url: built.url },
  })
  return written === 'exists' ? MOVED : { done: true }
}

// Step: the tables. Only while the database has none of Akrogon's, so nothing is ever applied over existing records.
export async function createTables(): Promise<Answer> {
  await requireSetup(['tables'])
  try { await applyDatabaseChanges(); return { done: true } } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    console.error('Creating the tables failed:', /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : (error as Error).name)
    if (code === 'BUSY' || code === 'MIGRATION_IN_PROGRESS') return { error: 'Another run is using the database. Wait a minute and press the button again.', link: { href: '/setup', text: 'Reload this page' } }
    if (code === 'TABLE_EXISTS') return { error: 'The database already holds a table that Akrogon needs. Make a new, empty database for Akrogon in cPanel and set up again.' }
    return { error: 'The tables could not be made, and the database may be partly changed. Open the maintenance page. It asks for the maintenance code, which is in the file maintenance-code.txt in the shared folder. There you can remove what was made and start again.', link: { href: '/maintenance', text: 'Open the maintenance page' } }
  }
}

// Step: what the installation runs. A lodge, a chapter, or both; the name and number of each body it runs, and for both the name used when no body is meant and how the
// blue and the red meet. One transaction with its entry (the setup code is the actor). Every answer writes a row for the lodge, so a copy is never asked twice: for a chapter
// alone it is a closed one, with no name (modules/offices/bodies.ts, openFrom). Of two people at once the primary key lets one in; the other is told.
const ASKED: Answer = { error: 'Somebody else answered this a moment ago.', link: { href: '/setup', text: 'Reload this page to see where setup stands' } }
/**
 * Setup step: saves which bodies the installation runs. Needs the setup cookie at stage bodies. Audit entry setup.bodies.saved, actor the setup code.
 */
export async function saveBodies(form: FormData): Promise<Answer> {
  try { await requireSetup(['bodies']) } catch (error) {
    // Somebody with the code who arrives just after another person answered is told so; anyone else, or any other stage, is refused.
    if ((await setupCookieValid()) && (await stage()) === 'administrator') return ASKED
    throw error
  }
  const text = (name: string) => String(form.get(name) ?? '').normalize('NFC').trim()
  const run = text('run')
  const values = Object.fromEntries(['run', 'lodgeName', 'lodgeNumber', 'chapterName', 'chapterNumber', 'sharedName', 'joinStyle'].map((name) => [name, text(name)]))
  if (run !== 'lodge' && run !== 'chapter' && run !== 'both') return { error: 'Choose what this installation runs.', field: 'run', values }
  const wanted = BODIES.filter((body) => run === 'both' || run === body)
  const names = {} as Record<(typeof BODIES)[number], { lodgeName: string; lodgeNumber: string }>
  for (const body of wanted) {
    const { values: v, errors } = validateBodyNames({ lodgeName: values[`${body}Name`], lodgeNumber: values[`${body}Number`] }, body)
    if (errors.lodgeName || errors.lodgeNumber) return { error: errors.lodgeName ?? errors.lodgeNumber, field: errors.lodgeName ? `${body}Name` : `${body}Number`, values }
    names[body] = v
  }
  const both = run === 'both'
  const style = both ? values.joinStyle || 'soft' : 'soft'
  if (!(joinStyles as readonly string[]).includes(style)) return { error: 'Choose how the blue and the red meet.', field: 'joinStyle', values }
  const sharedName = both ? (values.sharedName ?? '') : ''
  if (sharedName.length > 120 || /\p{C}/u.test(sharedName)) return { error: 'The name for both must be 120 characters or fewer, in plain letters.', field: 'sharedName', values }
  try {
    await audited(setupActor, async (em) => {
      const now = new Date()
      for (const body of BODIES) {
        if (!wanted.includes(body) && body === 'chapter') continue // a lodge alone has no row for a chapter
        const n = names[body]
        em.create(LodgeSettings, { slot: slotOf(body), version: 1, lodgeName: n?.lodgeName ?? '', lodgeNumber: n?.lodgeNumber ?? '', jurisdiction: '', financialYearStartMonth: 1, financialYearStartDay: 1, updatedAt: now, closedAt: n ? null : now })
      }
      em.create(InstallationSettings, { slot: 1, look: 'full', updatedAt: now, sharedName: sharedName || null, joinStyle: style })
      await em.flush() // two answers at once meet on the rows' primary key: one fails
      return { result: null, entry: { action: 'setup.bodies.saved', recordType: 'lodge_settings', recordId: '1', changes: { runs: { from: null, to: run } } } }
    })
    return { done: true }
  } catch (error) {
    if (changedByOther(error)) return ASKED
    throw error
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
const MAIL_FIELD: Record<string, string> = { EAUTH: 'password', ECONNECTION: 'host', ESOCKET: 'host', ETIMEDOUT: 'host', EDNS: 'host', EENVELOPE: 'to', EMESSAGE: 'from' }
/**
 * Setup step: sends a real test message, then keeps the mail settings in config.json. Needs the setup cookie at stage administrator. Nothing is saved when the test fails.
 */
export async function saveEmail(form: FormData): Promise<Answer> {
  await requireSetup(['administrator'])
  const text = (name: string) => String(form.get(name) ?? '').trim()
  const shown = { host: text('host'), port: text('port'), user: text('user'), from: text('from'), to: text('to') }
  const port = Number(shown.port || 587)
  const from = normaliseEmail(shown.from), to = normaliseEmail(shown.to)
  const password = String(form.get('password') ?? '')
  const bad = (error: string, field?: string): Answer => ({ error, field, values: shown })
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(shown.host)) return bad('The mail server name is not valid. It looks like mail.example.org.', 'host')
  if (!Number.isInteger(port) || port < 1 || port > 65535) return bad('The port must be a number from 1 to 65535. It is usually 465 or 587.', 'port')
  if (!shown.user || shown.user.length > 120 || /\p{Cc}/u.test(shown.user) || password.length > 200 || /\p{Cc}/u.test(password)) return bad('Enter the user name and the password of the mail account.', 'user')
  if (!from) return bad('The address the messages come from must be one plain email address.', 'from')
  if (!to) return bad('The address the test message goes to must be one plain email address.', 'to')
  const smtp = { host: shown.host.toLowerCase(), port, user: shown.user, password, from }
  let timer: NodeJS.Timeout | undefined
  try {
    const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('slow'), { code: 'ETIMEDOUT' })), 45_000) })
    await Promise.race([sendWith(smtp, to, 'Akrogon test message', 'This is a test from Akrogon. If you can read it, Akrogon can send email, and sign-in codes will reach you.\n'), limit])
  } catch (error) {
    clearTimeout(timer)
    const code = mailReason(error)
    console.error('The test message failed:', MAIL_WHY[code] ? code : (error as Error).name)
    return bad(`${MAIL_WHY[code] ?? 'The test message could not be sent. Check each detail again.'} Nothing was saved.`, MAIL_FIELD[code] ?? 'host')
  }
  clearTimeout(timer)
  // The wait above may have been long: setup may have closed meanwhile (the Administrator was made in another tab). Ask again, with nothing slow before the write.
  await requireSetup(['administrator'])
  changeConfig((raw) => { raw.smtp = { ...smtp, testRecipient: to } })
  return { done: true, sent: to } // the address is the person's own, typed a moment ago: the page says where the test went
}
