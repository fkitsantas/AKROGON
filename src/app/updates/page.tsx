import { allowed } from '../../modules/offices/guard'
import { pendingCount, updatesView } from '../../modules/updates/service'
import { checkNow } from './actions'
import { ApplyForm } from './apply-form'
import { explain } from './messages'
import { UpdateForm } from './update-form'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Updates' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

export default async function Updates() {
  if (!(await allowed('updates.manage'))) return <main><h1>Updates</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></main>
  const { settings: { channel, automatic }, check, state, running, newer } = await updatesView()
  const waiting = await allowed('database.apply').then((yes) => yes ? pendingCount() : 0).catch(() => 0)
  const available = check?.available && newer(check.available.version, running) ? check.available : null
  return <main>
    <h1>Updates</h1>
    <p>This site is running Akrogon <strong>{running}</strong>. <a href="/backups">Backups</a></p>
    {waiting > 0 && <section aria-labelledby="waiting"><h2 id="waiting">Database changes are waiting</h2><ApplyForm count={waiting} /></section>}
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
