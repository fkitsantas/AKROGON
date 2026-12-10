import 'server-only'
import { createHmac } from 'node:crypto'
import { cookies } from 'next/headers'
import { readSetupCode } from '../../platform/setup'
import { same } from '../pilot/access'
import { stage, type Stage } from './stage'

// Who may use the setup screens: whoever read the setup code from shared/setup-code.txt. The cookie is signed with the code itself, so
// it dies when the code file is deleted, and nothing else (no pilot secret, no key) can make one. Path=/setup, so a browser sends it to
// no other page. It opens the setup screens' own actions and becoming the first Administrator (src/modules/offices/bootstrap.ts), and it
// never passes requirePermission(): it opens no backup, setting, update or history.
export const COOKIE = 'akrogon_setup'
export const SESSION_SECONDS = 2 * 3600
const clean = (text: string) => text.toLowerCase().replace(/[^0-9a-f]/g, '')
const sign = (code: string, expires: string) => createHmac('sha256', code).update(`setup-session:${expires}`).digest('hex')
/**
 * The error every setup refusal throws.
 */
export const forbidden = () => new Error('FORBIDDEN')

// The 32 characters in what was entered, or null. Spaces, dashes and line breaks inside the code are ignored, as before. Text copied along
// with the code (a file name, a label) would add letters to it, so when that does not make exactly 32, a single separate run of 32 is taken.
// Nothing here says how close an entry was.
const WHOLE = /^[0-9a-f]{32}$/
/**
 * Finds the 32-hex setup code in what was typed, or null.
 */
export function findSetupCode(entered: string): string | null {
  if (entered.length > 500) return null
  const all = clean(entered)
  if (WHOLE.test(all)) return all
  const runs = entered.toLowerCase().match(/(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/g)
  return runs?.length === 1 ? runs[0]! : null
}

/**
 * Makes a setup cookie value from the code typed, or null when it is wrong.
 */
export function startSetupSession(entered: string): string | null {
  const code = readSetupCode()
  if (!code || !same(clean(entered), code)) return null
  const expires = String(Date.now() + SESSION_SECONDS * 1000)
  return `${expires}.${sign(code, expires)}`
}
/**
 * True when the request has a valid setup cookie for the current code.
 */
export async function setupCookieValid(): Promise<boolean> {
  const code = readSetupCode()
  const [expires = '', signature = ''] = ((await cookies()).get(COOKIE)?.value ?? '').split('.')
  return !!code && same(signature, sign(code, expires)) && Number(expires) > Date.now()
}

// Every setup action calls this first. It checks the code and the stage itself: a hidden button, or the page, decides nothing.
export async function requireSetup(allowed: readonly Stage[]): Promise<Stage> {
  if (!(await setupCookieValid())) throw forbidden()
  const now = await stage()
  if (!allowed.includes(now)) throw forbidden()
  return now
}
