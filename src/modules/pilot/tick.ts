// The scheduled call as the settings page sees it. The tick itself is recorded as a pilot event elsewhere.

import 'server-only'
import { entityManager } from '../../platform/db'
import { requirePermission } from '../offices/guard'
import { PilotEvent } from './entities'

// When the scheduled call last arrived, for whoever may manage updates: the hosting account is the business of the person who looks after it, not of every person who sees the settings. null: never. Throws FORBIDDEN or a database error.
export async function lastScheduledCall(): Promise<string | null> {
  await requirePermission('updates.manage')
  const row = await (await entityManager()).findOne(PilotEvent, { kind: 'tick' }, { orderBy: { createdAt: 'desc' } })
  return row ? row.createdAt.toISOString() : null
}
