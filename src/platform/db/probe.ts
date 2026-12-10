import 'server-only'
import { openOrm } from '../db'
import { existingTables } from './created'

// Tries a database that the setup wizard has been given, before anything is saved: connects within a time limit, asks which server it is
// and which version, and looks for tables that Akrogon would create. Nothing is written to the database. Answers are plain codes, never
// the driver's text (which can hold the address or the user name) and never the password.
/** The server kinds Akrogon supports. */
export type Flavour = 'mariadb' | 'mysql' | 'postgres'
/** The answer of probeDatabase: a working server and version, or a plain reason. */
export type Probe =
  | { ok: true; flavour: Flavour; version: string }
  | { ok: false; reason: 'password' | 'database' | 'unreachable' | 'slow' | 'old' | 'taken' | 'failed'; flavour?: Flavour; version?: string }

// Older versions are past end of life (docs/deployment-strategy.md). PostgreSQL 17 is the only version that has been tested.
/** The oldest version of each server that Akrogon accepts. */
export const MINIMUM: Record<Flavour, [number, number]> = { mariadb: [10, 11], mysql: [8, 4], postgres: [17, 0] }
const atLeast = (version: string, [major, minor]: [number, number]) => {
  const [a = 0, b = 0] = version.split('.').map(Number)
  return a > major || (a === major && b >= minor)
}

const CODES: Record<string, Exclude<Probe, { ok: true }>['reason']> = {
  ER_ACCESS_DENIED_ERROR: 'password', ER_DBACCESS_DENIED_ERROR: 'password', '28P01': 'password', '28000': 'password', '42501': 'password',
  ER_BAD_DB_ERROR: 'database', '3D000': 'database',
  ECONNREFUSED: 'unreachable', ENOTFOUND: 'unreachable', EAI_AGAIN: 'unreachable', EHOSTUNREACH: 'unreachable', ENETUNREACH: 'unreachable', ECONNRESET: 'unreachable', PROTOCOL_CONNECTION_LOST: 'unreachable',
  ETIMEDOUT: 'slow',
}
// The driver may wrap the real error: look at it and at what it names as its cause.
function reasonOf(error: unknown): Exclude<Probe, { ok: true }>['reason'] {
  for (let e = error as { code?: string; cause?: unknown } | undefined, depth = 0; e && depth < 4; e = e.cause as typeof e, depth++) {
    if (e.code && CODES[e.code]) return CODES[e.code]!
  }
  return 'failed'
}

const TIMEOUT = Symbol('timeout')
/** Tries a database the setup wizard was given and returns a code, never the driver's text. Closes its connection however it ends. */
export async function probeDatabase(server: 'mysql' | 'postgres', url: string, milliseconds = 8000): Promise<Probe> {
  let timer: NodeJS.Timeout | undefined
  // One time limit for everything: some drivers (PostgreSQL) connect only at the first query, which a silent server never answers.
  const timeout = new Promise<typeof TIMEOUT>((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), milliseconds) })
  const attempt = openOrm(server, url)
  attempt.catch(() => {}) // whoever loses the race below must not leave an unhandled rejection
  const work = (async (): Promise<Probe> => {
    const db = await attempt
    const postgres = server === 'postgres'
    const [row] = (await db.em.getConnection().execute('select version() as v')) as { v: string }[]
    const text = String(row?.v ?? '')
    const flavour: Flavour = postgres ? 'postgres' : /mariadb/i.test(text) ? 'mariadb' : 'mysql'
    const version = (postgres ? /PostgreSQL (\d+(?:\.\d+)?)/.exec(text)?.[1] : /^(\d+\.\d+(?:\.\d+)?)/.exec(text)?.[1]) ?? ''
    if (!version) return { ok: false, reason: 'failed' }
    if (!atLeast(version, MINIMUM[flavour])) return { ok: false, reason: 'old', flavour, version }
    if ((await existingTables({ db, postgres })).length) return { ok: false, reason: 'taken', flavour, version }
    return { ok: true, flavour, version }
  })()
  work.catch(() => {})
  try {
    const result = await Promise.race([work, timeout])
    if (result === TIMEOUT) return { ok: false, reason: 'slow' }
    return result
  } catch (error) {
    console.error('Trying the database failed:', (error as { code?: string }).code ?? (error as Error).name) // a code, never the message
    return { ok: false, reason: reasonOf(error) }
  } finally {
    clearTimeout(timer)
    // The connection is closed whoever won: a late one is closed as soon as it opens.
    void attempt.then((db) => db.close(true)).catch(() => {})
  }
}
