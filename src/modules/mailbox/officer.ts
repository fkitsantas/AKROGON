import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { audited, type Entry } from '../audit/service'
import { bodyOfOffice } from '../offices/bodies'
import { Office } from '../offices/entities'
import { forbidden, heldHere, holdings, requireForRecord, requireSession } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { Mailbox } from './entities'
import { refuse, uuid } from './schemas'
import type { Officer } from '../members/shared'

// How a person with mailbox.connect reaches one office or mailbox (service.ts, client-grants.ts): the right is checked first and again, after the office's row is locked, inside the transaction.
export const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const

export async function ofOffice(officeIdValue: unknown): Promise<{ actor: Officer; officeId: string; body: Body }> {
  await requireSession()
  const officeId = uuid(officeIdValue)
  const scope = await bodyOfOffice(await entityManager(), officeId)
  const actor = await requireForRecord('mailbox.connect', scope && isBody(scope) ? scope : 'any')
  if (!actor.id) throw forbidden()
  if (!scope || !isBody(scope)) throw refuse('NOT_FOUND') // the Administrator's own office keeps no mailbox here
  return { actor: actor as Officer, officeId, body: scope }
}
export async function ofMailbox(idValue: unknown): Promise<{ actor: Officer; officeId: string; body: Body; id: string }> {
  await requireSession()
  const id = uuid(idValue)
  const found = await (await entityManager()).findOne(Mailbox, { id }, { fields: ['id', 'officeId'] })
  if (!found) { await requireForRecord('mailbox.connect', 'any'); throw refuse('NOT_FOUND') }
  return { ...(await ofOffice(found.officeId)), id }
}

// `archivedOk`: pausing and removing stay possible for an archived office (a mailbox must be able to be switched off); connecting and changing a password are not.
export async function mutate<T>(a: { actor: Officer; officeId: string; body: Body }, work: (em: EntityManager, office: Office) => Promise<{ result: T; entry: Entry | Entry[] }>, archivedOk = false): Promise<T> {
  try {
    return await retrying(() => audited(a.actor, async (em) => {
      const office = await em.findOne(Office, { id: a.officeId }, lockWrite) // the first statement: changes of one office's mailboxes go one after the other
      if (!office) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, a.actor.id, LockMode.PESSIMISTIC_READ), a.body)).has('mailbox.connect')) throw forbidden()
      if (office.archivedAt && !archivedOk) throw refuse('ARCHIVED')
      return work(em, office)
    }))
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED')
    throw error
  }
}

