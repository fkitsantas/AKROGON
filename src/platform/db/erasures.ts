// Server only. Applies again, after a restore, the erasures and candidate clearings recorded in revocations.jsonl, so an older backup does not bring back
// a person who was erased. Plain SQL is used where the restored schema may be older than this release. Called by recovery.ts and migration.ts, never by a page.

import 'server-only'
import { LockMode } from '@mikro-orm/core'
// oxlint-disable-next-line no-restricted-imports -- applying the erasures again is part of a restore, which the platform runs, and the code that erases is the one eraseMember uses (as in history.ts)
import { FORMER, anonymisePerson } from '../../modules/members/anonymise.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { Membership, Person } from '../../modules/members/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import type { Body } from '../../modules/offices/permissions.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { AuditEntry } from '../../modules/audit/entities.ts'
import { orm, transaction } from '../db'
import { erasedPeople, revokedCandidates } from '../revocations'
import { columnExists, tableExists } from './restore'
import type { HistoryActor } from './history'

// After a restore: every candidate in the registry who was cleared or deleted is cleared or deleted again (#144). Plain statements, each only if the table and the column are there, repeatable, run by
// both steps below because the first one to run may be on a schema that is not current. A cleared row keeps the body, the outcome and the day; a candidate that is not in the restored data is skipped.
/** Clears or deletes again each candidate listed in revocations.jsonl. Safe to repeat. */
export async function clearCandidates(): Promise<void> {
  const listed = revokedCandidates()
  if (!listed.length || !(await tableExists('candidates'))) return
  const db = (await orm()).em.getConnection()
  const columns: string[] = []
  for (const c of ['first_name', 'last_name', 'email', 'proposer_id', 'seconder_id', 'meeting_id']) if (await columnExists('candidates', c)) columns.push(c)
  for (const { id, action } of listed) {
    if (action === 'delete') await db.execute('delete from candidates where id = ?', [id])
    else if (columns.length) await db.execute(`update candidates set ${columns.map((c) => `${c} = null`).join(', ')} where id = ?`, [id])
  }
}

// After a restore: every erasure (a person in a body) in <shared>/revocations.jsonl is made again, with the same code as the first time, one transaction each, and one history entry each.
// Safe to repeat (a membership that is already erased is skipped, so a repeat writes nothing more) and safe for a person who is not in the restored data. Returns how many were erased now.
// Call it when the restored data has this release's schema: right after the restore if no migration is pending, otherwise after they are applied. Its errors are not caught.
/** Erases again each person listed in revocations.jsonl, one transaction and one history entry each. Returns how many were erased now. */
export async function reapplyErasures(actor: HistoryActor): Promise<number> {
  await clearCandidates()
  const erased = erasedPeople()
  if (!erased.length || !(await tableExists('people'))) return 0
  let done = 0
  for (const { id, body } of erased) {
    await transaction(async (em) => {
      const membership = await em.findOne(Membership, { personId: id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      const person = membership && !membership.erasedAt ? await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) : null
      if (!person) return
      await anonymisePerson(em, person, body as Body)
      em.create(AuditEntry, { action: 'member.erased', recordType: 'person', recordId: id, body, changes: { details: { from: null, to: 'personal data, again after a restore' } }, actorKind: actor.kind, actorId: actor.id, actorName: actor.name.slice(0, 120), officeId: actor.officeId, officeName: actor.officeName, result: 'success' })
      await em.flush()
      done++
    })
  }
  return done
}

// Before the site opens after a restore: whatever schema the restored data has, every listed person loses the means to sign in. Plain statements on tables and columns that have existed
// since the first release (people.user_id/email, users.email, sessions.user_id, notices.user_id, passkeys.user_id, sign_in_challenges.email, invitations.email, memberships.linked_at), each one only if its table is there, and
// each repeatable. The person's own name fields on people (first_name, last_name, known_as, the ones anonymisePerson writes) are replaced here too, each only if its column is there, so the record shows "Former member" at once; what stays visible until the update is only the names copied into the history, files, degrees and statuses. people.user_id stays, so that reapplyErasures can still find the sign-in; anonymised_at is not set, so it still runs in full. The person's name and the rest are erased by reapplyErasures once the schema is current; this only closes the door meanwhile. Errors are not caught.
/** Cuts sign-in for every listed person on any schema, before the site opens. */
export async function cutAccess(): Promise<void> {
  await clearCandidates()
  const erased = erasedPeople()
  if (!erased.length || !(await tableExists('people'))) return
  const db = (await orm()).em.getConnection()
  const has = { sessions: await tableExists('sessions'), challenges: await tableExists('sign_in_challenges'), invitations: await tableExists('invitations'), users: await tableExists('users'), memberships: await tableExists('memberships'), notices: await tableExists('notices'), passkeys: await tableExists('passkeys') }
  for (const id of new Set(erased.map((e) => e.id))) {
    const bodies = erased.filter((e) => e.id === id).map((e) => e.body)
    if (has.memberships) for (const body of bodies) await db.execute('update memberships set linked_at = null where person_id = ? and body = ?', [id, body])
    // A body that is not in the list still has the person: their sign-in, address and name stay for it, as eraseMember leaves them.
    if (has.memberships && ((await db.execute('select body from memberships where person_id = ?', [id])) as { body: string }[]).some((m) => !bodies.includes(m.body))) continue
    const [p] = (await db.execute('select email, user_id from people where id = ?', [id])) as { email: string | null; user_id: string | null }[]
    if (!p) continue
    const emails = [p.email]
    if (p.user_id && has.users) emails.push(...((await db.execute('select email from users where id = ?', [p.user_id])) as { email: string }[]).map((u) => u.email))
    if (p.user_id && has.sessions) await db.execute('delete from sessions where user_id = ?', [p.user_id])
    if (p.user_id && has.passkeys) await db.execute('delete from passkeys where user_id = ?', [p.user_id])
    if (p.user_id && has.notices) await db.execute('delete from notices where user_id = ?', [p.user_id])
    for (const email of emails.filter((e): e is string => !!e)) {
      if (has.challenges) await db.execute('delete from sign_in_challenges where email = ?', [email])
      if (has.invitations) await db.execute('delete from invitations where email = ?', [email])
    }
    if (p.user_id && has.users) await db.execute('update users set email = ? where id = ?', [`erased-${p.user_id}@erased.invalid`, p.user_id])
    await db.execute('update people set email = null where id = ?', [id])
    // Same values as anonymisePerson (FORMER and #<first 8 of the id>).
    if (await columnExists('people', 'first_name')) await db.execute('update people set first_name = ? where id = ?', [FORMER, id])
    if (await columnExists('people', 'last_name')) await db.execute('update people set last_name = ? where id = ?', [`#${id.slice(0, 8)}`, id])
    for (const c of ['phone', 'address']) if (await columnExists('people', c)) await db.execute(`update people set ${c} = null where id = ?`, [id])
    if (await columnExists('people', 'known_as')) await db.execute('update people set known_as = null where id = ?', [id])
  }
}
