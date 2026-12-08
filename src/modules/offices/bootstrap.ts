import 'server-only'
import { changedByOther } from '../../platform/db'
import { audited } from '../audit/service'
import { currentPerson, requireRecentCode } from '../auth/session'
import { markSetupDone, removeSetupCode } from '../../platform/setup'
import { pilotSecretValid } from '../pilot/access'
import { setupCookieValid } from '../setup/access'
import { stage } from '../setup/stage'
import { Office, OfficeAssignment } from './entities'
import { personActor, pilotMayAdminister } from './guard'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME } from './permissions'
import { addDefaultOffices } from './service'

// The first Administrator: the last step of the setup wizard, and still the pilot pages' button. The person has signed in (which proves the
// address and gives no access) and has either the pilot secret (while nobody holds the office now) or the setup code's cookie (while nobody has
// EVER held it: setup is closed for good by the first assignment, ended or not). The sign-in must be recent, because this gives the whole
// installation away. The setup cookie opens nothing else: it never passes requirePermission().
const refuse = (code: string) => Object.assign(new Error(code), { code })

export type Become = 'done' | 'taken'
export async function becomeAdministrator(email: string): Promise<Become> {
  const person = await currentPerson()
  // The button names the address: a page left open under another person's session promotes nobody by accident.
  const pilot = (await pilotSecretValid()) && (await pilotMayAdminister().catch(() => false))
  const setup = !pilot && (await setupCookieValid()) && (await stage()) === 'administrator'
  if (!person || person.email !== email || !(pilot || setup)) throw refuse('FORBIDDEN')
  await requireRecentCode(person) // one rule for a sensitive action: a code entered in the last 15 minutes
  try {
    await audited(personActor(person, ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME), async (em) => {
      if (!(await em.findOne(Office, { id: ADMIN_OFFICE_ID }))) em.create(Office, { id: ADMIN_OFFICE_ID, name: ADMIN_OFFICE_NAME, seats: 1, sortOrder: 0 })
      await em.flush() // two at once meet on the office's key or the assignment's: one waits, then fails
      // Through setup, any assignment at all counts: an ended one means setup was over long ago.
      if (await em.count(OfficeAssignment, setup ? { officeId: ADMIN_OFFICE_ID } : { officeId: ADMIN_OFFICE_ID, activeMarker: 1 })) throw refuse('TAKEN')
      em.create(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, userId: person.id, capacity: 'holder', seat: 1, startedAt: new Date(), endedAt: null, activeMarker: 1 })
      return { result: null, entry: { action: 'office.administrator.first', recordType: 'office', recordId: ADMIN_OFFICE_ID } }
    })
    // After the commit, in this order: the marker that closes setup for good without asking the database, then the code. A kill between any two
    // leaves setup closed (the database says so, and the next visit writes the marker and deletes the code).
    try { markSetupDone() } catch (error) { console.error('Writing the setup marker failed:', (error as { code?: string }).code ?? (error as Error).name) }
    removeSetupCode()
    // The usual offices, by the same service as the button on /offices (it checks the new Administrator's permission, takes the locks and writes the
    // history). Last, and on its own: if it fails, or an older copy has no tables for it yet, the person is still the Administrator and the button does the rest.
    try { await addDefaultOffices() } catch (error) { console.error('Adding the starting offices failed:', (error as { code?: string }).code ?? (error as Error).name) }
    return 'done'
  } catch (error) {
    if ((error as { code?: string }).code === 'TAKEN' || changedByOther(error)) return 'taken'
    throw error
  }
}
