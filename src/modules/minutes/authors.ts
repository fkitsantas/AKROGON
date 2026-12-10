import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { Minutes, MinutesVersion } from './entities'

// Erasure of a person (members/anonymise.ts, inside its transaction): the name copied onto the versions of minutes that these sign-ins wrote becomes `name`. Only the minutes of `body`
// (every body when `body` is null: the last erasure). The user id and the office stay. Not a service: no permission check, the caller made them. PDFs already made keep the name (docs/guides/personal-data-and-erasure.md).
export async function renameAuthors(em: EntityManager, body: string | null, userIds: string[], name: string): Promise<void> {
  const ids = body ? (await em.find(Minutes, { body }, { fields: ['id'] })).map((m) => m.id) : null
  if (ids && !ids.length) return
  await em.nativeUpdate(MinutesVersion, { ...(ids ? { minutesId: { $in: ids } } : {}), authorUserId: { $in: userIds } }, { authorName: name })
}
