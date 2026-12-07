import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { config } from '../../platform/config'

export const COOKIE = 'akrogon_pilot'
const digest = (value: string) => createHash('sha256').update(value).digest()
export const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
export const cookieValue = () => createHmac('sha256', config().pilotSecret).update('pilot-session').digest('hex')

export async function allowed(): Promise<boolean> {
  const cookie = (await cookies()).get(COOKIE)?.value
  const header = (await headers()).get('x-akrogon-pilot')
  return (!!cookie && same(cookie, cookieValue())) || (!!header && same(header, config().pilotSecret))
}
export async function requireAccess() {
  if (!(await allowed())) throw new Error('FORBIDDEN')
}
export const forbidden = () => Response.json({ error: 'forbidden' }, { status: 403 })
