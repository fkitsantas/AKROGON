import 'server-only'
import { cache } from 'react'
import { FALLBACK_ZONE, validZone } from '../../platform/zone'
import { sharedSettings } from './shared'

// The installation's time zone (one for the lodge and the chapter, modules/lodge/shared.ts): the zone every day and time on a page is read in. Read once per request.
// No permission is needed to know the zone, and a failure (no table yet, a database that is down) never stops a page: it falls back to the default zone.
export const lodgeZone = cache(async (): Promise<string> => {
  try { return validZone((await sharedSettings()).timezone) } catch { return FALLBACK_ZONE }
})
