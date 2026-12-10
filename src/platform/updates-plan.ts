// What the scheduled task does about an update that changes the database (docs/deployment-strategy.md, "Upgrades"). Pure, so a test can run it
// with no database and no files. Used by src/modules/updates/scheduled.ts.
export type Step = 'apply' | 'notify' | 'none'
export type Marker = { state: string; to: string; automatic?: boolean; notified?: boolean }

/**
 * `apply`: the new release is running, its backup is checked and the switch is on: run the same path as the Apply button.
 * `notify`: the run ended `failed` and nobody has been told yet. Never `apply` again after a failure: MariaDB and MySQL cannot undo a migration.
 * Only an update the scheduled task installed is touched: one a person started is applied by a person.
 */
export function nextStep({ automatic, marker, version }: { automatic: boolean; marker: Marker | null; version: string }): Step {
  if (!automatic || !marker?.automatic || marker.notified) return 'none'
  if (marker.state === 'prepared' && marker.to === version) return 'apply'
  return marker.state === 'failed' ? 'notify' : 'none'
}

// Refusals that mean "not yet" (the launcher has not accepted the release, another process is working): the next tick may try again.
// Any other refusal leaves the site closed for a person, who is emailed once.
const LATER = new Set(['BUSY', 'UNFINISHED', 'UPDATE_NOT_ACCEPTED', 'LOST', 'MIGRATION_IN_PROGRESS', 'RESTART_NEEDED'])
/** True when a refusal means 'not yet': the schedule tries again on its next run and tells nobody. */
export const worthWaiting = (code: string) => LATER.has(code)

/**
 * What the Administrators are told after the schedule's run ended with `code`: `rolled-back` (the backup and the previous release are back and the
 * site is open: nothing was lost), `closed` (the site stays on /maintenance for a person). A refusal that may pass tells nobody.
 */
export const told = (code: string): 'rolled-back' | 'closed' | null => (code === 'ROLLED_BACK' ? 'rolled-back' : worthWaiting(code) ? null : 'closed')
