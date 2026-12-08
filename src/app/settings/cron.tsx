import { personMay } from '../../modules/offices/guard'
import { recentEvents } from '../../modules/pilot/service'
import { config, shared } from '../../platform/config'
import { Sheet } from '../_ui/parts'

const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// The time of the last scheduled call, read from the tick's own record: null if none has arrived, undefined if it cannot be read.
export const lastTick = () => recentEvents().then((events) => events.find((e) => e.kind === 'tick')?.at ?? null, () => undefined)

// The scheduled call, for this installation. The secret is shown only to a person who may apply database changes (the Administrator), on this
// page only, and is never logged. If the last call cannot be read the page says so instead of failing. The long instructions are open until a call has arrived.
export async function Cron({ last }: { last: string | null | undefined }) {
  const secret = await personMay('database.apply')
  const header = `${shared()}/tick-header`
  return <Sheet title="Scheduled work" id="cron">
    <p>{last === undefined ? 'Akrogon could not read whether the scheduled call has arrived.' : last ? `The last scheduled call arrived on ${time(last)}.` : 'No scheduled call has arrived yet. Reload this page about 15 minutes after adding the job.'}</p>
    <details className="how" open={!last}>
      <summary>How to add the scheduled call in cPanel</summary>
      <p>Akrogon does its scheduled work (sending queued messages, checking for updates) only when something calls it. In cPanel, open <strong>Cron Jobs</strong> and add a job that runs every 15 minutes with this command:</p>
      <pre>{`curl -fsS -X POST -H @${header} https://${config().hosts[0]}/api/internal/tick >/dev/null`}</pre>
      {secret
        ? <><p>First make the file <code>{header}</code> in File Manager, with this one line in it, and set its permissions to 600:</p><pre>{`x-akrogon-tick: ${config().tickSecret}`}</pre></>
        : <p>The file <code>{header}</code> holds the secret line. Only the Administrator is shown it here.</p>}
    </details>
  </Sheet>
}
