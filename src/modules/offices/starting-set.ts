import type { EntityManager } from '@mikro-orm/core'
import { Office, OfficePermission } from './entities'
import { CAPACITIES, DEFAULT_OFFICES, type Body, type DefaultOffice } from './permissions'

// The offices a body starts with. The chapter's is empty until the Royal Arch's own list is written (the next step of #93): the hook is here, and nothing else needs to change.
export const STARTING_SETS: Record<Body, readonly DefaultOffice[]> = { lodge: DEFAULT_OFFICES, chapter: [] }
// Writes the body's starting set, in its order, in the caller's transaction, and returns the names written. Called by the first Administrator's action and when a body is added.
export function writeStartingSet(em: EntityManager, body: Body): string[] {
  STARTING_SETS[body].forEach((preset, i) => {
    const office = em.create(Office, { name: preset.name, description: preset.description, seats: preset.seats, sortOrder: i + 1, body })
    for (const capacity of CAPACITIES) for (const permission of preset[capacity]) em.create(OfficePermission, { officeId: office.id, capacity, permission })
  })
  return STARTING_SETS[body].map((o) => o.name)
}

// Two offices are the same if their names are, ignoring case: the database key compares bytes and does not know that.
export const sameName = (a: string, b: string) => a.toLocaleLowerCase('en') === b.toLocaleLowerCase('en')
