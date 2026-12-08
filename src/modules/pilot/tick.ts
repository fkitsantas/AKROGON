import 'server-only'
import { entityManager } from '../../platform/db'
import { requirePermission } from '../offices/guard'
import { PilotEvent } from './entities'

// When the scheduled call last arrived, for whoever may see the settings page (which says the same). null: never. Throws FORBIDDEN or a database error.
export async function lastScheduledCall(): Promise<string | null> {
  await requirePermission('settings.view')
  const row = await (await entityManager()).findOne(PilotEvent, { kind: 'tick' }, { orderBy: { createdAt: 'desc' } })
  return row ? row.createdAt.toISOString() : null
}
