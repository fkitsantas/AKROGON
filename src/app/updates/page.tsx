import { lodgeZone } from '../../modules/lodge/zone'
import { dateTimeIn } from '../../platform/zone'
import { allowed } from '../../modules/offices/guard'
import { pendingCount, updatesView } from '../../modules/updates/service'
import { readMaintenance } from '../../platform/maintenance'
import { ActionButton } from '../_ui/ActionButton'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, Row, Rows, SignedOut } from '../_ui/parts'
import { checkNow } from './actions'
import { ApplyForm } from './apply-form'
import { explain } from './messages'
import { UpdateForm } from './update-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Updates'

export default async function Updates({ searchParams }: { searchParams: Promise<{ dialog?: string; now?: string }> }) {
  if (!(await allowed('updates.manage'))) return <Members title={TITLE} current="/updates"><PageHeading title={TITLE} /><SignedOut /></Members>
  const zone = await lodgeZone(); const time = (value: string) => dateTimeIn(value, zone)
  const { settings: { channel, automatic }, check, state, running, newer } = await updatesView()
  const { dialog, now } = await searchParams
  const waiting = await allowed('database.apply').then((yes) => yes ? pendingCount() : 0).catch(() => 0)
  const available = check?.available && newer(check.available.version, running) ? check.available : null
  const checked = check && !check.error
  const checkForm = <form action={checkNow}><div className="acts"><ActionButton className="plain" working="Checking…">Check for updates</ActionButton></div></form>
  return <Members title={TITLE} current="/updates">
    <PageHeading title={TITLE} lead={<>Akrogon keeps itself up to date from here. Copies of the records are on the <a href="/backups">Backups page</a>.</>} />
    {now === running && <Notice tone="ok" label="Updated." role="status">Now running Akrogon {running}.</Notice>}
    {readMaintenance()?.state === 'failed' && <Notice tone="bad" label="The database changes stopped part-way." role="alert">The site is closed to visitors and Akrogon will not try again by itself. <a href="/maintenance">Open the maintenance page</a>: it has the backup made before the update and the way to put things right. This notice stays until that is done.</Notice>}
    {state?.state === 'failed' && newer(state.to, running) && <Notice tone="bad" label="Problem:" role="alert">Version {state.to} did not work on this site, so the previous version was put back. Akrogon is still running {running}.</Notice>}
    {check?.error && <Notice tone="bad" label="Problem:" role="alert">The last attempt did not work. {explain(check.error)}</Notice>}
    {waiting > 0 && <section className="sheet" aria-labelledby="hero">
      <h2 id="hero" className="ca-big">The update is installed. {waiting} database change{waiting === 1 ? ' is' : 's are'} waiting.</h2>
      <ApplyForm count={waiting} />
    </section>}
    {channel === 'off' ? <Notice label="Updates are off.">Updates are switched off in the configuration.</Notice>
      : available ? <section className="sheet" aria-labelledby={waiting > 0 ? 'ready' : 'hero'}>
        <h2 id={waiting > 0 ? 'ready' : 'hero'} className={waiting > 0 ? undefined : 'ca-big'}>Akrogon {available.version} is ready.</h2>
        <p className="quiet">You are running {running}.{waiting > 0 && ' Apply the database changes above first if you can: the update makes its backup from the tables as they are.'}</p>
        <h3>What is new</h3>
        <p className="ca-notes">{available.notes}</p>
        <UpdateForm key={available.version} version={available.version} changesDatabase={available.changesDatabase} running={running} open={dialog === 'update'} />
      </section>
      : waiting > 0 ? null : <section className="sheet" aria-labelledby="hero">
        <h2 id="hero" className="ca-big">{checked ? <>Akrogon is up to date. You are running {running}.</> : <>You are running Akrogon {running}.</>}</h2>
        <p className="quiet">{check ? `Last checked ${time(check.at)}.` : 'Akrogon has not looked for a newer version yet.'}</p>
        {checkForm}
      </section>}
    <section className="sheet" aria-labelledby="details">
      <details className="how quiet"><summary id="details">Details</summary>
        <Rows>
          <Row name="Version" detail={`Running ${running}`} />
          <Row name="Last checked" detail={check ? `${time(check.at)}.` : 'Not checked yet.'} />
          <Row name="Installing" detail={`${automatic ? 'New versions are installed automatically, unless they change the database.' : 'New versions are installed only when you choose.'}${channel === 'preview' ? ' This site receives test versions.' : ''}`} />
        </Rows>
        {channel !== 'off' && (available || waiting > 0) && checkForm}
      </details>
    </section>
  </Members>
}
