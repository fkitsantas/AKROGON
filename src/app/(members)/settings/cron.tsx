import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'
import { personMay } from '../../../modules/offices/guard'
import { lastScheduledCall } from '../../../modules/pilot/tick'
import { config, shared } from '../../../platform/config'
import { scheduledWorkRunning } from '../../../platform/readiness'
import { Sheet } from '../../_ui/parts'


// The time of the last scheduled call, read from the tick's own record: null if none has arrived, undefined if it cannot be read.
export const lastTick = () => lastScheduledCall().then((at) => at, () => undefined) // the service checks that the person may manage updates

// What counts as running is decided once, in platform/readiness.ts (Home says the same).
export type Schedule = 'running' | 'late' | 'never' | 'unknown'
/** The scheduled call's state from its last time: running, late, never seen, or unknown (not readable). */
export function schedule(last: string | null | undefined): Schedule {
  if (last === undefined) return 'unknown'
  if (last === null) return 'never'
  return scheduledWorkRunning(last) ? 'running' : 'late'
}
/** True when the person needs the steps: no call has arrived yet, or the calls have stopped. */
export const needsHelp = (last: string | null | undefined) => ['never', 'late'].includes(schedule(last))
/** A short, plain 'how long ago' for a time string, for the scheduled-call status. */
export function ago(last: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(last).getTime()) / 60_000))
  if (minutes < 2) return 'less than 2 minutes ago'
  if (minutes < 120) return `${minutes} minutes ago`
  return minutes < 2880 ? `${Math.round(minutes / 60)} hours ago` : `${Math.round(minutes / 1440)} days ago`
}

// What the state means, in words and a mark, so the colour is never the only sign.
export function ScheduleStatus({ last, zone }: { last: string | null | undefined; zone: string }) {
  const time = (value: string) => dateTimeIn(value, zone)
  const s = schedule(last)
  const [mark, word, tone, text] = {
    running: ['✓', 'Running', 'ok', `The last call arrived on ${time(last!)} (${ago(last!)}).`],
    late: ['!', 'Stopped?', 'warn', `The last call arrived on ${time(last!)} (${ago(last!)}). It should arrive every 15 minutes, so the job may have been removed or may not be working.`],
    never: ['!', 'Not seen yet', 'warn', 'No scheduled call has arrived yet. Add the job below, then look here again about 15 minutes later.'],
    unknown: ['?', 'Cannot tell', 'warn', 'Akrogon could not read whether the scheduled call has arrived. Try again in a moment.'],
  }[s]
  return <p className="se-status"><span className={`state ${tone}`}><span aria-hidden="true">{mark} </span>{word}.</span> {text}</p>
}

// The scheduled call, for this installation. The secret is shown only to a person who may apply database changes (the Administrator), on this
// page only, and is never logged. If the last call cannot be read the page says so instead of failing. The instructions show only while no call has arrived or the calls have stopped: help is for when it does not work.
export async function Cron({ last }: { last: string | null | undefined }) {
  const secret = await personMay('database.apply')
  const header = `${shared()}/tick-header`
  return <Sheet title="Scheduled work" id="cron">
    {needsHelp(last) && <p className="quiet">Some of Akrogon&rsquo;s work (sending queued messages, checking for updates) happens only when something calls it every 15 minutes. Your hosting account has to be told to do that.</p>}
    <ScheduleStatus last={last} zone={await lodgeZone()} />
    {needsHelp(last) && <div className="stack">
      <h3>How to add the scheduled call in cPanel</h3>
      <p>In cPanel, open <strong>Cron Jobs</strong> and add a job that runs every 15 minutes with this command:</p>
      <pre>{`curl -fsS -X POST -H @${header} https://${config().hosts[0]}/api/internal/tick >/dev/null`}</pre>
      {secret
        ? <><p>First make the file <code>{header}</code> in File Manager, with this one line in it, and set its permissions to 600:</p><pre>{`x-akrogon-tick: ${config().tickSecret}`}</pre></>
        : <p>The file <code>{header}</code> holds the secret line. Only the Administrator is shown it here.</p>}
    </div>}
  </Sheet>
}
