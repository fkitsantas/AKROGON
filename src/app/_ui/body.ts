// Which body (lodge or chapter) a page is about, from `?body=`. Display and choice only: every service checks the permission for the body it is given.
import { currentPerson } from '../../modules/auth/session'
import { visibleBodies } from '../../modules/offices/shell'
import { isBody, type Body } from '../../modules/offices/permissions'

// Which body a page is about: `?body=chapter` when the person belongs to it (or nobody is known), else their first body, else the lodge. It only chooses what to show and what to
// pass to the service; the service decides who may. Addresses without `?body=` are the lodge's, as they were before bodies.
export async function bodyFrom(searchParams: Promise<Record<string, string | string[] | undefined>>): Promise<Body> {
  return (await bodyChoice(searchParams)).body
}
// The same, with the bodies the person may switch between (for the tabs of a screen that has both).
export async function bodyChoice(searchParams: Promise<Record<string, string | string[] | undefined>>): Promise<{ body: Body; bodies: Body[] }> {
  const asked = (await searchParams).body
  const wanted = isBody(Array.isArray(asked) ? asked[0] : asked) ? ((Array.isArray(asked) ? asked[0] : asked) as Body) : null
  const person = await currentPerson().catch(() => null)
  const mine = person ? await visibleBodies(person.id).catch(() => []) : []
  if (wanted && (!mine.length || mine.includes(wanted))) return { body: wanted, bodies: mine }
  return { body: mine.includes('lodge') || !mine.length ? 'lodge' : mine[0]!, bodies: mine }
}
// The address of a body's page: the lodge's has no query, so that a lodge-only site keeps its addresses.
export const hrefIn = (path: string, body: Body) => (body === 'lodge' ? path : `${path}?body=${body}`)
