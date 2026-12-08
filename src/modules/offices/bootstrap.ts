import 'server-only'
import { changedByOther } from '../../platform/db'
import { audited } from '../audit/service'
import { currentPerson } from '../auth/session'
import { pilotSecretValid } from '../pilot/access'
import { Office, OfficeAssignment } from './entities'
import { personActor, pilotMayAdminister } from './guard'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME } from './permissions'

// The first Administrator, until the setup wizard does this. The person has signed in (which proves the address and gives no access) and
// pilot access is valid, and nobody holds the office yet. The sign-in must be recent, because this gives the whole installation away.
export const FRESH_MS = 15 * 60_000
const refuse = (code: string) => Object.assign(new Error(code), { code })

export type Become = 'done' | 'taken'
export async function becomeAdministrator(email: string): Promise<Become> {
  const person = await currentPerson()
  // The button names the address: a page left open under another person's session promotes nobody by accident.
  if (!person || person.email !== email || !(await pilotSecretValid()) || !(await pilotMayAdminister().catch(() => false))) throw refuse('FORBIDDEN')
  if (Date.now() - person.signedInAt.getTime() > FRESH_MS) throw refuse('SIGN_IN_AGAIN')
  try {
    await audited(personActor(person, ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME), async (em) => {
      if (!(await em.findOne(Office, { id: ADMIN_OFFICE_ID }))) em.create(Office, { id: ADMIN_OFFICE_ID, name: ADMIN_OFFICE_NAME })
      await em.flush() // two at once meet on the office's key or the assignment's: one waits, then fails
      if (await em.count(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, activeMarker: 1 })) throw refuse('TAKEN')
      em.create(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, userId: person.id, startedAt: new Date(), endedAt: null, activeMarker: 1 })
      return { result: null, entry: { action: 'office.administrator.first', recordType: 'office', recordId: ADMIN_OFFICE_ID } }
    })
    return 'done'
  } catch (error) {
    if ((error as { code?: string }).code === 'TAKEN' || changedByOther(error)) return 'taken'
    throw error
  }
}
