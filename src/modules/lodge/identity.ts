import 'server-only'
import { entityManager } from '../../platform/db'
import { slotOf } from '../offices/bodies'
import type { Body } from '../offices/permissions'
import { LodgeSettings } from './entities'

// The name of a body, for the top of the members' menu, the tab title and the emails. It needs no permission, as the name is the one the public website shows,
// and it is never an error: before the first save, or when the database cannot answer, it is null and the caller says "Akrogon".
export async function bodyName(body: Body): Promise<string | null> {
  try { return (await (await entityManager()).findOne(LodgeSettings, { slot: slotOf(body) }))?.lodgeName || null } catch { return null }
}
/**
 * The lodge's saved name, or null.
 */
export const lodgeName = () => bodyName('lodge')
