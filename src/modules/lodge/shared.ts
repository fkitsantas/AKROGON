import 'server-only'
import { entityManager } from '../../platform/db'
import { LodgeSettings } from './entities'
import { InstallationSettings } from './installation'
import { defaults } from './schemas'

// The choices that are one for the whole installation, so that a page that is not about one body never shows two: time zone, currency, date format, language, and
// the name used when no body is meant. Each comes from the installation's row, field by field, then from the lodge's own row (where an installation set up before
// bodies saved them), then from the defaults. A chapter-only installation has no lodge row and still has a time zone. No permission is needed to read them.
export type Shared = { timezone: string; currency: string; dateFormat: string; language: string; sharedName: string | null; joinStyle: 'soft' | 'line' }

export async function sharedSettings(): Promise<Shared> {
  const em = await entityManager()
  const [row, lodge] = await Promise.all([em.findOne(InstallationSettings, { slot: 1 }), em.findOne(LodgeSettings, { slot: 1 })])
  return {
    timezone: row?.timezone ?? lodge?.timezone ?? defaults.timezone,
    currency: row?.currency ?? lodge?.currency ?? defaults.currency,
    dateFormat: row?.dateFormat ?? lodge?.dateFormat ?? defaults.dateFormat,
    language: row?.language ?? lodge?.language ?? defaults.language,
    sharedName: row?.sharedName ?? null,
    joinStyle: row?.joinStyle === 'line' ? 'line' : 'soft',
  }
}
