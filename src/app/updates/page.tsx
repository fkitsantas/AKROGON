import { allowed } from '../../modules/pilot/access'
import { currentVersion, lastCheck, newer, settings, updateState } from '../../platform/updates'
import { checkNow } from './actions'
import { explain } from './messages'
import { UpdateForm } from './update-form'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Updates' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

export default async function Updates() {
  if (!(await allowed())) return <main><h1>Updates</h1><p><a href="/pilot">Sign in first</a>, then come back to this page.</p></main>
  const { channel, automatic } = settings(), check = lastCheck(), state = updateState(), running = currentVersion()
  const available = check?.available && newer(check.available.version, running) ? check.available : null
  return <main>
    <h1>Updates</h1>
    <p>This site is running Akrogon <strong>{running}</strong>. <a href="/backups">Backups</a></p>
    {state?.state === 'failed' && newer(state.to, running) && <p role="alert">Version {state.to} did not work on this site, so the previous version was put back.</p>}
    {channel === 'off' ? <p>Updates are switched off in the configuration.</p> : <>
      {available ? <>
        <h2>Akrogon {available.version} is available</h2>
        <p style={{ whiteSpace: 'pre-wrap' }}>{available.notes}</p>
        <UpdateForm key={available.version} version={available.version} changesDatabase={available.changesDatabase} />
      </> : check && !check.error ? <p>This is the latest version.</p> : null}
      {check?.error && <p role="alert">The last attempt did not work. {explain(check.error)}</p>}
      <form action={checkNow}><button>Check for updates</button></form>
      <p>{check ? `Last checked ${time(check.at)}.` : 'Not checked yet.'} {automatic ? 'New versions are installed automatically, unless they change the database.' : 'New versions are installed only when you choose.'}{channel === 'preview' && ' This site receives test versions.'}</p>
    </>}
  </main>
}
