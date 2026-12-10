import { allowed, allowedAnywhere } from '../../../modules/offices/guard'
import type { InstallationPermission } from '../../../modules/offices/permissions'
import { backups } from '../../../modules/pilot/backups'
import { lastScheduledCall } from '../../../modules/pilot/tick'
import { pendingCount, updatesView } from '../../../modules/updates/service'
import { emailIsSetUp, scheduledWorkRunning } from '../../../platform/readiness'
import { dateTimeIn, daysUntilCalendarDay } from '../../../platform/zone'

// What the Administrator is shown on Home. Each check is read through a service that checks its permission itself (`allowed` only decides whether to ask),
// and has three answers: `ok: true`, `ok: false` (needs doing), `ok: null` (it could not be read: never counted as fine). None of this needs the
// offices tables, so it is shown on a copy whose database changes have not been applied yet, which is when the first one matters most.
export type Check = { key: string; name: string; detail: string; ok: boolean | null; href: string; button: string }
const DAY = 86_400_000
export const when = (value: string, zone: string) => dateTimeIn(value, zone)
const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)
const may = (permission: Parameters<typeof allowed<InstallationPermission>>[0]) => allowed(permission).catch(() => false)

/**
 * The checks an Administrator sees on Home (database, last backup, update, email, scheduled work). Each one is included only when the person may
 * see it (`allowed`), and each is read through a service that checks its own permission. Read only; nothing is changed. `now` is for tests.
 */
export async function adminChecks(zone: string, now = Date.now()): Promise<Check[]> {
  const [apply, backup, update] = await Promise.all((['database.apply', 'backups.manage', 'updates.manage'] as const).map(may))
  const settings = await allowedAnywhere('settings.view').catch(() => false)
  const out: Check[] = []
  if (apply) out.push(await pendingCount().then((n): Check => ({ key: 'database', name: n ? 'The lodge’s records need bringing up to date' : 'The lodge’s records are up to date', detail: n ? `${n} ${n === 1 ? 'change is' : 'changes are'} waiting. Until it is done, some pages may not work.` : 'No database change is waiting.', ok: n === 0, href: '/updates', button: 'Open updates' }), (): Check => ({ key: 'database', name: 'The lodge’s records', detail: 'Whether a change is waiting could not be read.', ok: null, href: '/updates', button: 'Open updates' })))
  if (backup) out.push(await backups().then((files): Check => {
    const newest = files.map((f) => f.at).sort().at(-1)
    const age = newest ? Math.floor((now - new Date(newest).getTime()) / DAY) : 0
    return newest
      ? { key: 'backup', name: age >= 7 ? `The last backup was ${days(age)} ago` : 'A recent backup is kept', detail: `Last backup: ${when(newest, zone)}.`, ok: age < 7, href: '/backups', button: 'Make a backup' }
      : { key: 'backup', name: 'No backup has been made yet', detail: 'A backup lets the lodge go back if something goes wrong.', ok: false, href: '/backups', button: 'Make a backup' }
  }, (): Check => ({ key: 'backup', name: 'Backups', detail: 'The list of backups could not be read.', ok: null, href: '/backups', button: 'Open backups' })))
  if (update) out.push(await updatesView().then((view): Check => {
    const ready = view.check?.available && view.newer(view.check.available.version, view.running) ? view.check.available.version : null
    return ready
      ? { key: 'update', name: `Akrogon ${ready} is ready`, detail: `Running ${view.running}.`, ok: false, href: '/updates', button: 'Open updates' }
      : { key: 'update', name: 'Akrogon is up to date', detail: view.check && !view.check.error ? `Running ${view.running}. Last checked ${when(view.check.at, zone)}.` : `Running ${view.running}. Newer versions have not been looked for yet.`, ok: true, href: '/updates', button: 'Open updates' }
  }, (): Check => ({ key: 'update', name: 'Updates', detail: 'The state of updates could not be read.', ok: null, href: '/updates', button: 'Open updates' })))
  if (settings) {
    out.push(emailIsSetUp()
      ? { key: 'email', name: 'Sign-in codes are emailed', detail: 'Email is set up.', ok: true, href: '/settings', button: 'Open settings' }
      : { key: 'email', name: 'Sign-in codes cannot be emailed', detail: 'Email is not set up. People can sign in only with the recovery file.', ok: false, href: '/settings', button: 'Set up email' })
  }
  if (update) { // scheduled work and the server are the host's business: only a person who may manage updates is told
    out.push(await lastScheduledCall().then((at): Check => at && scheduledWorkRunning(at, now)
      ? { key: 'schedule', name: 'Scheduled work is running', detail: `Last seen ${when(at, zone)}.`, ok: true, href: '/settings', button: 'Open settings' }
      : { key: 'schedule', name: at ? 'Scheduled work has stopped' : 'Scheduled work has not started', detail: at ? `It was last seen ${when(at, zone)}. Messages and update checks wait for it.` : 'Nothing has called it yet. Messages and update checks wait for it.', ok: false, href: '/settings#cron', button: 'See how' },
    (): Check => ({ key: 'schedule', name: 'Scheduled work', detail: 'Whether it is running could not be read.', ok: null, href: '/settings#cron', button: 'See how' })))
  }
  return out
}

// The day a task is due is a calendar day; it is overdue from the next day on, not during its own day, and "today" is today in the lodge's zone.
/** True when a task due on `dueAt` is overdue: from the day after its due day, in the lodge's zone. Display only. */
export const overdue = (dueAt: string | null, zone: string, now = Date.now()) => !!dueAt && daysUntilCalendarDay(dueAt, new Date(now), zone) < 0
