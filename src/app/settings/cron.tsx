import { personMay } from '../../modules/offices/guard'
import { recentEvents } from '../../modules/pilot/service'
import { config, shared } from '../../platform/config'

const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// The scheduled call, for this installation. The secret is shown only to a person who may apply database changes (the Administrator), on this
// page only, and is never logged. The last call is read from the tick's own record; if it cannot be read the page says so instead of failing.
export async function Cron() {
  const secret = await personMay('database.apply')
  const last = await recentEvents().then((events) => events.find((e) => e.kind === 'tick')?.at ?? null, () => undefined)
  const header = `${shared()}/tick-header`
  return <>
    <p>Akrogon does its scheduled work (sending queued messages, checking for updates) only when something calls it. In cPanel, open <strong>Cron Jobs</strong> and add a job that runs every 15 minutes with this command:</p>
    <pre>{`curl -fsS -X POST -H @${header} https://${config().hosts[0]}/api/internal/tick >/dev/null`}</pre>
    {secret
      ? <><p>First make the file <code>{header}</code> in File Manager, with this one line in it, and set its permissions to 600:</p><pre>{`x-akrogon-tick: ${config().tickSecret}`}</pre></>
      : <p>The file <code>{header}</code> holds the secret line. Only the Administrator is shown it here.</p>}
    <p>{last === undefined ? 'Akrogon could not read whether the scheduled call has arrived.' : last ? `The last scheduled call arrived on ${time(last)}.` : 'No scheduled call has arrived yet. Reload this page about 15 minutes after adding the job.'}</p>
  </>
}
