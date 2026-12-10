import 'server-only'
import { createHmac } from 'node:crypto'
import { cookies } from 'next/headers'
import { inMaintenance, maintenanceCode, readMaintenance } from '../../platform/maintenance'
import { same } from '../pilot/access'

// Who may use the maintenance page. Sign-in data may be in the damaged database, so the proof is a code that Akrogon wrote to
// shared/maintenance-code.txt (mode 0600) when it entered maintenance: whoever can read that folder already controls the hosting
// account. The code is never shown, logged or sent; it is removed when maintenance ends. It has 128 random bits, so there is no counter
// or lockout that a stranger could use to keep the Administrator out. The cookie is signed with the code itself, so a new code
// ends every earlier session, and nothing else (no pilot secret, no key) can make one.
export const COOKIE = 'akrogon_maintenance'
export const SESSION_SECONDS = 8 * 3600
const clean = (text: string) => text.toLowerCase().replace(/[^0-9a-f]/g, '')
const sign = (code: string, expires: string) => createHmac('sha256', code).update(`maintenance-session:${expires}`).digest('hex')

/**
 * Makes a maintenance cookie value from the code typed, or null when it is wrong or the installation is not in maintenance.
 */
export function startSession(entered: string): string | null {
  const code = maintenanceCode()
  if (!code || !inMaintenance() || !same(clean(entered), code)) return null
  const expires = String(Date.now() + SESSION_SECONDS * 1000)
  return `${expires}.${sign(code, expires)}`
}
/**
 * True when this request carries a valid maintenance cookie during maintenance. Never asks the database.
 */
export async function maintenanceAllowed(): Promise<boolean> {
  const code = maintenanceCode()
  const [expires = '', signature = ''] = ((await cookies()).get(COOKIE)?.value ?? '').split('.')
  return !!code && inMaintenance() && same(signature, sign(code, expires)) && Number(expires) > Date.now()
}
/**
 * Throws FORBIDDEN unless maintenanceAllowed().
 */
export async function requireMaintenanceAccess() {
  if (!(await maintenanceAllowed())) throw new Error('FORBIDDEN')
}

// The person who started a restore from the Backups page was allowed to (restoreBackup checked, before it began), and the page they were on
// is closed to them now, so they are handed the maintenance session. Only for the attempt this very call entered (its id comes from the
// error restoreChosen() threw, and never goes to the browser): a marker that belongs to someone else's update, migration or restore gives nothing.
// Called only by restoreBackup, after its own permission check: nothing here may ask the database, which a restore is replacing.
export function maintenanceSessionFor(attempt: string | undefined): string | null {
  const m = readMaintenance()
  if (!attempt || m?.id !== attempt || m.state !== 'restoring') return null
  const code = maintenanceCode()
  return code ? startSession(code) : null
}
