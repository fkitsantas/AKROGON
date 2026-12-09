import 'server-only'
import { LockMode } from '@mikro-orm/core'
// oxlint-disable-next-line no-restricted-imports -- applying the erasures again is part of a restore, which the platform runs, and the code that erases is the one eraseMember uses (as in history.ts)
import { anonymisePerson } from '../../modules/members/anonymise.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { Person } from '../../modules/members/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { AuditEntry } from '../../modules/audit/entities.ts'
import { transaction } from '../db'
import { erasedPeople } from '../revocations'
import { tableExists } from './restore'
import type { HistoryActor } from './history'

// After a restore: every person whose erasure is in <shared>/revocations.jsonl is erased again, with the same code as the first time, one transaction each, and one history entry each.
// Safe to repeat (a person who is already erased is skipped, so a repeat writes nothing more) and safe for a person who is not in the restored data. Returns how many were erased now.
// Call it when the restored data has this release's schema: right after the restore if no migration is pending, otherwise after they are applied. Its errors are not caught.
export async function reapplyErasures(actor: HistoryActor): Promise<number> {
  const ids = erasedPeople()
  if (!ids.length || !(await tableExists('people'))) return 0
  let done = 0
  for (const id of ids) {
    await transaction(async (em) => {
      const person = await em.findOne(Person, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (!person || person.anonymisedAt) return
      await anonymisePerson(em, person)
      em.create(AuditEntry, { action: 'member.erased', recordType: 'person', recordId: id, changes: { details: { from: null, to: 'personal data, again after a restore' } }, actorKind: actor.kind, actorId: actor.id, actorName: actor.name.slice(0, 120), officeId: actor.officeId, officeName: actor.officeName, result: 'success' })
      await em.flush()
      done++
    })
  }
  return done
}
