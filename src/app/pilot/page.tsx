import { headers } from 'next/headers'
import { pilotPermitted } from '../../modules/offices/guard'
import { report } from '../../modules/pilot/service'
import { applyMigrations, redirectProbe, restartApp, sendEmail, signIn, writeRow } from './actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Akrogon pilot' }

const checks = [
  ['1. Apply migrations', applyMigrations], ['2. Write a row', writeRow], ['3. Send test email', sendEmail],
  ['4. Redirect probe', redirectProbe], ['5. Restart the app', restartApp],
] as const

export default async function Pilot() {
  if (!(await pilotPermitted())) {
    return <main><h1>Akrogon pilot</h1><form action={signIn}>
      <label>Pilot secret <input name="secret" type="password" autoComplete="off" required /></label> <button>Open</button>
    </form></main>
  }
  return <main>
    <h1>Akrogon pilot</h1>
    <p><a href="/sign-in">Sign in</a> · <a href="/updates">Updates</a> · <a href="/backups">Backups</a> · <a href="/settings">Settings</a> · <a href="/audit">History</a></p>
    {checks.map(([label, action]) => <form key={label} action={action} data-check={label.slice(0, 1)} style={{ display: 'inline-block', margin: '0 .5rem .5rem 0' }}><button>{label}</button></form>)}
    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(await report(await headers()), null, 2)}</pre>
  </main>
}
