import 'server-only'
import { LockMode } from '@mikro-orm/core'
import { changedByOther } from '../../platform/db'
import { audited, type Entry } from '../audit/service'
import { currentPerson, requireRecentCode } from '../auth/session'
import { markSetupDone, removeSetupCode } from '../../platform/setup'
import { pilotSecretValid } from '../pilot/access'
import { setupCookieValid } from '../setup/access'
import { stage } from '../setup/stage'
import { Office, OfficeAssignment, OfficePermission } from './entities'
import { personActor, pilotMayAdminister } from './guard'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, CAPACITIES, DEFAULT_OFFICES, HEAD_ROLES } from './permissions'

// The first Administrator and the usual offices of a Craft lodge (DEFAULT_OFFICES, in their order): the last step of the setup wizard, and still the pilot pages' button. The person has signed in (which proves the
// address and gives no access) and has either the pilot secret (while nobody holds the office now) or the setup code's cookie (while nobody has
// EVER held it: setup is closed for good by the first assignment, ended or not). The sign-in must be recent, because this gives the whole
// installation away. The setup cookie opens nothing else: it never passes requirePermission().
// The person, the offices and their history entries are made in ONE transaction: if any of it fails, none of it exists and setup can be done again.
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
      // The first statement, as the gate of the offices service is: two setups at once are taken one after the other. When the office does not exist yet they meet on its key below.
      if (!(await em.findOne(Office, { id: ADMIN_OFFICE_ID }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }))) em.create(Office, { id: ADMIN_OFFICE_ID, name: ADMIN_OFFICE_NAME, seats: 1, sortOrder: 0 })
      await em.flush() // two at once meet on the office's key or the assignment's: one waits, then fails
      // Through setup, any assignment at all counts: an ended one means setup was over long ago.
      if (await em.count(OfficeAssignment, setup ? { officeId: ADMIN_OFFICE_ID } : { officeId: ADMIN_OFFICE_ID, activeMarker: 1 })) throw refuse('TAKEN')
      em.create(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, userId: person.id, capacity: 'holder', seat: 1, startedAt: new Date(), endedAt: null, activeMarker: 1 })
      const entry: Entry[] = [{ action: 'office.administrator.first', recordType: 'office', recordId: ADMIN_OFFICE_ID }]
      // A pilot page may give the seat again to a site that has its offices already: then only the seat is given.
      if (!(await em.count(Office, { id: { $ne: ADMIN_OFFICE_ID } }))) {
        DEFAULT_OFFICES.forEach((preset, i) => {
          const office = em.create(Office, { name: preset.name, description: preset.description, seats: preset.seats, sortOrder: i + 1, role: preset.role ?? null, headMarker: preset.role && HEAD_ROLES.includes(preset.role) ? 1 : null })
          for (const capacity of CAPACITIES) for (const permission of preset[capacity]) em.create(OfficePermission, { officeId: office.id, capacity, permission })
        })
        entry.push({ action: 'office.defaults.added', recordType: 'office', recordId: 'defaults', body: 'lodge', changes: { offices: { from: null, to: DEFAULT_OFFICES.map((o) => o.name).join(', ') } } })
      }
      return { result: null, entry }
    })
    // After the commit, in this order: the marker that closes setup for good without asking the database, then the code. A kill between any two
    // leaves setup closed (the database says so, and the next visit writes the marker and deletes the code).
    try { markSetupDone() } catch (error) { console.error('Writing the setup marker failed:', (error as { code?: string }).code ?? (error as Error).name) }
    removeSetupCode()
    return 'done'
  } catch (error) {
    if ((error as { code?: string }).code === 'TAKEN' || changedByOther(error)) return 'taken'
    throw error
  }
}
