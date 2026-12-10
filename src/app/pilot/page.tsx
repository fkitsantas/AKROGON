import { headers } from 'next/headers'
import { pilotPermitted } from '../../modules/offices/guard'
import { report } from '../../modules/pilot/service'
import { Solo } from '../_ui/Solo'
import { Field } from '../_ui/parts'
import { applyMigrations, redirectProbe, restartApp, sendEmail, signIn, writeRow } from './actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Akrogon pilot' }

const checks = [
  ['1. Apply migrations', applyMigrations], ['2. Write a row', writeRow], ['3. Send test email', sendEmail],
  ['4. Redirect probe', redirectProbe], ['5. Restart the app', restartApp],
] as const

/** /pilot: the host checks and a report. With no pilot cookie it asks for the pilot secret and shows nothing else. */
export default async function Pilot() {
  if (!(await pilotPermitted())) {
    return <Solo title="Akrogon pilot"><h1>Akrogon pilot</h1><form action={signIn}>
      <Field label="Pilot secret"><input name="secret" type="password" autoComplete="off" required /></Field>
      <div className="acts"><button>Open</button></div>
    </form></Solo>
  }
  return <Solo title="Akrogon pilot" wide>
    <h1>Akrogon pilot</h1>
    <ul className="links"><li><a href="/sign-in">Sign in</a></li><li><a href="/updates">Updates</a></li><li><a href="/backups">Backups</a></li><li><a href="/settings">Settings</a></li><li><a href="/audit">History</a></li></ul>
    <div className="acts">{checks.map(([label, action]) => <form key={label} action={action} data-check={label.slice(0, 1)} className="inline"><button>{label}</button></form>)}</div>
    <pre>{JSON.stringify(await report(await headers()), null, 2)}</pre>
  </Solo>
}
