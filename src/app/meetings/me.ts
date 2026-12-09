import 'server-only'
import { personMay } from '../../modules/offices/guard'
import { BODIES, isBody, type Body } from '../../modules/offices/permissions'

// Which bodies' calendars this person may see, and edit. Display only: every service checks its own permission again.
export async function calendarsOf(): Promise<{ view: Body[]; edit: Body[] }> {
  const rights = await Promise.all(BODIES.map(async (b) => ({ b, view: await personMay('meetings.view', b).catch(() => false), edit: await personMay('meetings.edit', b).catch(() => false) })))
  return { view: rights.filter((r) => r.view).map((r) => r.b), edit: rights.filter((r) => r.edit).map((r) => r.b) }
}
export const chosenBody = (value: unknown, allowed: readonly Body[]): Body | null => (typeof value === 'string' && isBody(value) && allowed.includes(value) ? value : (allowed[0] ?? null))
