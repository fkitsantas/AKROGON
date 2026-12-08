import 'server-only'
import { entityManager } from '../../platform/db'
import { LodgeSettings } from './entities'

// The lodge's name, for the top of the members' menu and the tab title. It needs no permission, as the name is the one the public website shows,
// and it is never an error: before the first save, or when the database cannot answer, it is null and the caller says "Akrogon".
export async function lodgeName(): Promise<string | null> {
  try { return (await (await entityManager()).findOne(LodgeSettings, { slot: 1 }))?.lodgeName || null } catch { return null }
}
