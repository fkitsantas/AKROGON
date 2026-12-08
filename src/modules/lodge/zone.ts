import 'server-only'
import { cache } from 'react'
import { entityManager } from '../../platform/db'
import { FALLBACK_ZONE, validZone } from '../../platform/zone'
import { LodgeSettings } from './entities'

// The lodge's time zone, from its settings: the zone every day and time on a page is read in. Read once per request. No permission is needed to know the zone,
// and a failure (no table yet, a database that is down) never stops a page: it falls back to the default zone.
export const lodgeZone = cache(async (): Promise<string> => {
  try { return validZone((await (await entityManager()).findOne(LodgeSettings, { slot: 1 }))?.timezone) } catch { return FALLBACK_ZONE }
})
