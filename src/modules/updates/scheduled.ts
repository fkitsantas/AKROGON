import 'server-only'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { change, readMaintenance, settle } from '../../platform/maintenance'
import { applyDatabaseChanges, rollBack } from '../../platform/migration'
import { currentVersion, lastCheck, scheduledUpdate, settings } from '../../platform/updates'
import { nextStep, told, worthWaiting } from '../../platform/updates-plan'
import { record } from '../audit/service'
import { User } from '../auth/entities'
import { lodgeNameForMail } from '../lodge/service'
import { OfficeAssignment } from '../offices/entities'
import { updateActor } from '../offices/guard'
import { ADMIN_OFFICE_ID } from '../offices/permissions'

// What the scheduled task does for updates. The caller (src/app/api/internal/tick/route.ts) has checked the tick secret, which is this
// function's only authority: it acts as "Scheduled update" and takes no instruction from a request. Nothing here runs at startup.

/**
 * Called by the tick route only (after its secret check), as "Scheduled update". Checks for a release and installs it when the lodge chose
 * automatic updates. Writes `update.started` as the schedule's record, and returns the word `scheduledUpdate()` gave.
 */
export async function runScheduledUpdate(): Promise<string> {
  const result = await scheduledUpdate()
  if (result === 'installing') {
    const version = lastCheck()?.available?.version
    if (version) await record(updateActor, { action: 'update.started', recordType: 'release', recordId: version, result: 'started' }).catch(() => {})
  }
  return result
}

/**
 * Called by the tick route, and only while the site is closed. Applies the database changes of an update the schedule installed (the same
 * path as the Apply button) once the new release runs. A failed run is undone (rollBack) and never tried again; the Administrators are emailed
 * once. Returns 'waiting', 'applied', or the refusal code. Writes `database.applied` on success, as the schedule.
 */
export async function runScheduledApply(): Promise<string> {
  const marker = settle()
  const step = nextStep({ automatic: !!settings().automatic, marker, version: currentVersion() })
  if (step === 'none' || !marker) return 'waiting'
  let failed = 'stopped' // the refusal's code, for the tick's answer and its log: a code, never a message
  if (step === 'apply') {
    try {
      // A failed migration is rolled back by itself; only when that rollback cannot finish does the site stay closed for a person.
      const names = await applyDatabaseChanges(updateActor) // a failed migration is undone by itself: the backup and the previous release come back
      if (names.length) await record(updateActor, { action: 'database.applied', recordType: 'migration', recordId: names.at(-1)!, changes: { applied: { from: null, to: names } } })
      return 'applied'
    } catch (error) {
      const code = String((error as { code?: unknown }).code ?? 'FAILED').slice(0, 32)
      if (worthWaiting(code)) return code
      failed = code
    }
  }
  // A run that failed earlier and was not undone (the process was stopped): undone now, never run again.
  if (step === 'notify') { const error = await rollBack(updateActor); if (error) failed = String((error as { code?: unknown }).code ?? failed).slice(0, 32) }
  // A failure, or a run the schedule gave up: told once, and never run again by the schedule.
  const outcome = told(failed)
  if (!outcome) return failed
  if (outcome === 'closed') { // a rolled-back run has no marker left; a closed one is marked so that nobody is told twice
    if (readMaintenance()?.id !== marker.id) return failed
    try { change(marker.id, { notified: true }, ['prepared', 'failed', 'restoring']) } catch { return failed }
  }
  await tellAdministrators(marker.to, outcome).catch(() => {}) // mail may be unset or the database down; the Updates page and /maintenance say it too
  return failed
}

// The version and where to look: never a code, a token or a message.
async function tellAdministrators(version: string, outcome: 'rolled-back' | 'closed') {
  const em = await entityManager()
  const seats = await em.find(OfficeAssignment, { activeMarker: 1, officeId: ADMIN_OFFICE_ID, capacity: 'holder' }, { fields: ['userId'] })
  const users = seats.length ? await em.find(User, { id: { $in: seats.map((s) => s.userId) } }, { fields: ['email'] }) : []
  const name = await lodgeNameForMail()
  const text = outcome === 'rolled-back'
    ? `The automatic update to Akrogon ${version} failed and was rolled back; nothing was lost.\n\nThe database is as it was before the update, the previous version is running again and the site is open. The update will not be tried again by itself.\n`
    : `The automatic update to Akrogon ${version} stopped before it finished, and the site is closed to visitors until it is put right.\n\nA checked backup made before the update is kept. Nothing was tried again. Open https://${config().hosts[0]}/maintenance: it needs the code in the file maintenance-code.txt in the shared folder, and it offers the way back.\n`
  const subject = outcome === 'rolled-back' ? `Akrogon ${version}: the automatic update was rolled back` : `Akrogon ${version}: the automatic update stopped`
  for (const user of users) await sendMail(user.email, subject, text, name).catch(() => {})
}
