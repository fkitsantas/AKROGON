import 'server-only'
import type { EntityManager, LockMode } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import type { Actor } from '../audit/service'
import { bodyOfOffice } from '../offices/bodies'
import { Office } from '../offices/entities'
import { forbidden, holdings, personActor, requireSession } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { Mailbox, MailboxGrant } from './entities'
import { levelOf, MANAGE, type LiveGrant } from './levels'
import { refuse, uuid } from './schemas'

// Who may do what in one mailbox (docs/research/mailbox-approval-design.md, section 1). The level comes from two places, both read from the database on every call:
// the owner office's own permissions (levels.ts) and a live grant to another office of the same body. Never from the session or a verified email. A person with no level
// at all is told NOT_FOUND, as for a mailbox that does not exist; one with a lower level than the call needs is told FORBIDDEN. Nobody signed in is FORBIDDEN.
// The Administrator office has no level in anybody's mailbox: connecting is not reading.
export type Access = { actor: Actor & { id: string }; level: number; mailbox: { id: string; officeId: string; body: Body } }

// The live grants of a mailbox: those of an office that is archived stand still and give nothing (dormant), and come back if the office does.
export async function liveGrants(em: EntityManager, mailboxId: string): Promise<LiveGrant[]> {
  const grants = await em.find(MailboxGrant, { mailboxId, activeMarker: 1 }, { refresh: true })
  if (!grants.length) return []
  const open = new Set((await em.find(Office, { id: { $in: grants.map((g) => g.officeId) }, archivedAt: null }, { fields: ['id'] })).map((o) => o.id))
  return grants.filter((g) => open.has(g.officeId)).map((g) => ({ officeId: g.officeId, level: g.level }))
}

// `em` and `lock` are for a transaction that has locked the mailbox row: it asks again, with the seats read under lock.
export async function levelFor(em: EntityManager, userId: string, mailbox: { id: string; officeId: string; body: Body }, lock?: LockMode.PESSIMISTIC_READ) {
  return levelOf(await holdings(em, userId, lock), mailbox, await liveGrants(em, mailbox.id))
}

// The person's level in a mailbox, or an error. A person with no level is told NOT_FOUND, as for a mailbox that does not exist; one with too little is FORBIDDEN.
export async function requireMailbox(idValue: unknown, minimum: number): Promise<Access> {
  const person = await requireSession()
  const id = uuid(idValue)
  const em = await entityManager()
  const found = await em.findOne(Mailbox, { id }, { fields: ['id', 'officeId'] })
  const scope = found ? await bodyOfOffice(em, found.officeId) : null
  if (!found || !scope || !isBody(scope)) throw refuse('NOT_FOUND')
  const mailbox = { id: found.id, officeId: found.officeId, body: scope }
  const { level, officeId } = levelOf(await holdings(em, person.id), mailbox, await liveGrants(em, id))
  if (level < 1) throw refuse('NOT_FOUND')
  if (level < minimum) throw forbidden()
  const office = await em.findOne(Office, { id: officeId }, { fields: ['name'] })
  return { actor: personActor(person, officeId, office?.name ?? '') as Access['actor'], level, mailbox }
}
// requireMailbox at the manage level.
export const requireManage = (id: unknown) => requireMailbox(id, MANAGE)
