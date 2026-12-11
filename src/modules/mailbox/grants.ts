import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { audited, type Entry } from '../audit/service'
import { bodyOfOffice } from '../offices/bodies'
import { Office } from '../offices/entities'
import { forbidden, requireSession } from '../offices/guard'
import { Mailbox, MailboxGrant } from './entities'
import { levelFor, requireManage, type Access } from './access'
import { SEND } from './levels'
import { refuse, uuid } from './schemas'

// What an office lets another office of the same body do with one mailbox (docs/research/plan-mailboxes.md, step 3). Only level 4 (mailbox.manage in the owning office) may give,
// change or end a level, with a sign-in in the last 15 minutes (SIGN_IN_AGAIN otherwise). Every change is made in one transaction with its history entry, after the mailbox's row is
// locked (the first statement), and the person's level is read again under that lock: a holder who has just been replaced is refused. Levels given are 1 read, 2 draft, 3 send; never
// more than the giver's own, and never to an office of the other body or to the owning office itself (it already has its own levels).
// Errors have a `code`: FORBIDDEN, NOT_FOUND (also for a mailbox the person has no level in), BAD_INPUT, OTHER_BODY, ARCHIVED, UNCHANGED, CHANGED, SIGN_IN_AGAIN.
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const

async function mutate<T>(a: Access, work: (em: EntityManager) => Promise<{ result: T; entry: Entry }>): Promise<T> {
  try {
    return await retrying(() => audited(a.actor, async (em) => {
      const mailbox = await em.findOne(Mailbox, { id: a.mailbox.id }, lockWrite) // the first statement
      if (!mailbox) throw refuse('NOT_FOUND')
      if ((await levelFor(em, a.actor.id, a.mailbox, LockMode.PESSIMISTIC_READ)).level < 4) throw forbidden()
      return work(em)
    }))
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED')
    throw error
  }
}
const manager = async (idValue: unknown): Promise<Access> => { const a = await requireManage(idValue); await requireSession(true); return a }

export type GrantView = { officeId: string; officeName: string; level: number; since: string }
// What a manager of the mailbox sees of its sharing. Nobody else does: a lower level is FORBIDDEN, none NOT_FOUND.
export async function listGrants(idValue: unknown): Promise<GrantView[]> {
  const a = await requireManage(idValue)
  const em = await entityManager()
  const grants = await em.find(MailboxGrant, { mailboxId: a.mailbox.id, activeMarker: 1 }, { orderBy: { createdAt: 'asc' } })
  const names = new Map((await em.find(Office, { id: { $in: grants.map((g) => g.officeId) } }, { fields: ['id', 'name'] })).map((o) => [o.id, o.name]))
  return grants.map((g) => ({ officeId: g.officeId, officeName: names.get(g.officeId) ?? '', level: g.level, since: g.createdAt.toISOString() }))
}

// Gives the office the level, or changes the level it has. `input`: { office, level } with level 1 to 3.
export async function grantMailbox(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const a = await manager(idValue)
  const officeId = uuid(input.office), level = Number(input.level)
  if (!Number.isInteger(level) || level < 1 || level > SEND || level > a.level) throw refuse('BAD_INPUT')
  if (officeId === a.mailbox.officeId) throw refuse('BAD_INPUT')
  await mutate(a, async (em) => {
    const grantee = await em.findOne(Office, { id: officeId }, { fields: ['id', 'archivedAt'] })
    if (!grantee) throw refuse('NOT_FOUND')
    if ((await bodyOfOffice(em, officeId)) !== a.mailbox.body) throw refuse('OTHER_BODY')
    if (grantee.archivedAt) throw refuse('ARCHIVED')
    const live = await em.findOne(MailboxGrant, { mailboxId: a.mailbox.id, officeId, activeMarker: 1 }, lockWrite)
    if (live?.level === level) throw refuse('UNCHANGED')
    const entry: Entry = { action: 'mailbox.granted', recordType: 'mailbox', recordId: a.mailbox.id, officeId: a.mailbox.officeId, body: a.mailbox.body, changes: { grantee: { from: null, to: officeId }, level: { from: live?.level ?? null, to: level } } }
    if (live) live.level = level
    else em.create(MailboxGrant, { mailboxId: a.mailbox.id, officeId, level, activeMarker: 1, grantedBy: a.actor.id })
    return { result: undefined, entry }
  })
}

// Ends the level an office was given in the mailbox. Needs manage; the change is audited.
export async function endGrant(idValue: unknown, officeValue: unknown): Promise<void> {
  const a = await manager(idValue)
  const officeId = uuid(officeValue)
  await mutate(a, async (em) => {
    const live = await em.findOne(MailboxGrant, { mailboxId: a.mailbox.id, officeId, activeMarker: 1 }, lockWrite)
    if (!live) throw refuse('NOT_FOUND')
    live.activeMarker = null
    live.endedAt = new Date()
    live.endedBy = a.actor.id
    return { result: undefined, entry: { action: 'mailbox.grant.ended', recordType: 'mailbox', recordId: a.mailbox.id, officeId: a.mailbox.officeId, body: a.mailbox.body, changes: { grantee: { from: officeId, to: null }, level: { from: live.level, to: null } } } }
  })
}

export type SharingView = { mailboxes: { id: string; address: string; grants: GrantView[] }[]; offices: { id: string; name: string }[] }
// For the Sharing tab of an office: the office's mailboxes that the person manages, with who they are shared with, and the offices of the same body that could be given a level.
// null for a person who manages none, and for an office that does not exist or is of the other body: the same answer, so the tab is simply not drawn and nothing is learnt.
export async function sharingOf(officeValue: unknown): Promise<SharingView | null> {
  const person = await requireSession()
  const officeId = uuid(officeValue)
  const em = await entityManager()
  const body = await bodyOfOffice(em, officeId)
  if (body !== 'lodge' && body !== 'chapter') return null
  const mailboxes = []
  for (const m of await em.find(Mailbox, { officeId }, { orderBy: { address: 'asc' } })) {
    if ((await levelFor(em, person.id, { id: m.id, officeId, body })).level < 4) continue
    mailboxes.push({ id: m.id, address: m.address, grants: await listGrants(m.id) })
  }
  if (!mailboxes.length) return null
  const offices = await em.find(Office, { body, archivedAt: null, id: { $ne: officeId } }, { fields: ['id', 'name'], orderBy: { name: 'asc' } })
  return { mailboxes, offices: offices.filter((o) => o.id !== 'a3d1c0de-0000-4000-8000-000000000001').map((o) => ({ id: o.id, name: o.name })) }
}
