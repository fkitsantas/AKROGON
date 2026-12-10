import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { config } from '../../platform/config'

// Only the pilot secret: the cookie that /pilot sets, or the header the host checks send. It decides nothing by itself. The guard
// (src/modules/offices/guard.ts) lets it open the host checks always, and everything else only while there is no Administrator.
export const COOKIE = 'akrogon_pilot'
const digest = (value: string) => createHash('sha256').update(value).digest()
/**
 * Constant-time comparison of two strings (through their SHA-256).
 */
export const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
export const SESSION_SECONDS = 8 * 3600
const sign = (expires: string) => createHmac('sha256', config().pilotSecret).update(`pilot-session:${expires}`).digest('hex')

/**
 * A signed pilot cookie value, valid for SESSION_SECONDS.
 */
export function newCookie() {
  const expires = String(Date.now() + SESSION_SECONDS * 1000)
  return `${expires}.${sign(expires)}`
}
function validCookie(value: string) {
  const [expires = '', signature = ''] = value.split('.')
  return same(signature, sign(expires)) && Number(expires) > Date.now()
}

/**
 * True when the request has a valid pilot cookie or the pilot header. Decides nothing alone; see the guard.
 */
export async function pilotSecretValid(): Promise<boolean> {
  const cookie = (await cookies()).get(COOKIE)?.value
  const header = (await headers()).get('x-akrogon-pilot')
  return (!!cookie && validCookie(cookie)) || (!!header && same(header, config().pilotSecret))
}
/**
 * The 403 response for a refused pilot route.
 */
export const forbidden = () => Response.json({ error: 'forbidden' }, { status: 403 })
