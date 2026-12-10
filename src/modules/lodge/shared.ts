import 'server-only'
import { entityManager } from '../../platform/db'
import { InstallationSettings } from './installation'
import { sharedDefaults } from './schemas'

// The choices that are one for the whole installation, so that a page that is not about one body never shows two: time zone, currency, date format, language, and
// the name used when no body is meant. Each comes from the installation's row, field by field, then from the defaults, so a chapter-only installation, which has no lodge row,
// still has a time zone. No permission is needed to read them.
export type Shared = { timezone: string; currency: string; dateFormat: string; language: string; sharedName: string | null; joinStyle: 'soft' | 'line' }

/**
 * Reads the installation-wide choices. Needs no permission; callers decide what to show.
 */
export async function sharedSettings(): Promise<Shared> {
  const em = await entityManager()
  const row = await em.findOne(InstallationSettings, { slot: 1 })
  return {
    timezone: row?.timezone ?? sharedDefaults.timezone,
    currency: row?.currency ?? sharedDefaults.currency,
    dateFormat: row?.dateFormat ?? sharedDefaults.dateFormat,
    language: row?.language ?? sharedDefaults.language,
    sharedName: row?.sharedName ?? null,
    joinStyle: row?.joinStyle === 'line' ? 'line' : 'soft',
  }
}
