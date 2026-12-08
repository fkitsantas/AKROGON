import { allowed } from '../../modules/offices/guard'
import { pendingCount, updatesView } from '../../modules/updates/service'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, Row, Rows, SignedOut } from '../_ui/parts'
import { checkNow } from './actions'
import { ApplyForm } from './apply-form'
import { explain } from './messages'
import { UpdateForm } from './update-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Updates'
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

export default async function Updates() {
  if (!(await allowed('updates.manage'))) return <Members title={TITLE} current="/updates"><PageHeading title={TITLE} /><SignedOut /></Members>
  const { settings: { channel, automatic }, check, state, running, newer } = await updatesView()
  const waiting = await allowed('database.apply').then((yes) => yes ? pendingCount() : 0).catch(() => 0)
  const available = check?.available && newer(check.available.version, running) ? check.available : null
  return <Members title={TITLE} current="/updates">
    <PageHeading title={TITLE} lead={<>This site is running Akrogon <strong>{running}</strong>. Copies of the records are kept on the <a href="/backups">Backups page</a>.</>} />
    {waiting > 0 && <section className="sheet" aria-labelledby="waiting"><h2 id="waiting">Database changes are waiting</h2><ApplyForm count={waiting} /></section>}
    {state?.state === 'failed' && newer(state.to, running) && <Notice tone="bad" label="Problem:" role="alert">Version {state.to} did not work on this site, so the previous version was put back.</Notice>}
    {channel === 'off' ? <Notice label="Updates are off.">Updates are switched off in the configuration.</Notice> : <>
      {available ? <section className="sheet" aria-labelledby="available">
        <h2 id="available">Akrogon {available.version} is available</h2>
        <p className="notes">{available.notes}</p>
        <UpdateForm key={available.version} version={available.version} changesDatabase={available.changesDatabase} />
      </section> : null}
      {check?.error && <Notice tone="bad" label="Problem:" role="alert">The last attempt did not work. {explain(check.error)}</Notice>}
      <section className="sheet" aria-labelledby="check">
        <h2 id="check">Version and checks</h2>
        <Rows>
          <Row name="Version" detail={`Running ${running}`} state={available ? 'A newer one is ready' : check && !check.error ? 'This is the latest version.' : 'Not known'} tone={available ? 'warn' : check && !check.error ? 'ok' : undefined} />
          <Row name="Last checked" detail={check ? `${time(check.at)}.` : 'Not checked yet.'} />
          <Row name="Installing" detail={`${automatic ? 'New versions are installed automatically, unless they change the database.' : 'New versions are installed only when you choose.'}${channel === 'preview' ? ' This site receives test versions.' : ''}`} />
        </Rows>
        <form action={checkNow}><div className="acts"><button className="plain">Check for updates</button></div></form>
      </section>
    </>}
  </Members>
}
