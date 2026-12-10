import { lodgeZone } from '../../modules/lodge/zone'
import { dateTimeIn } from '../../platform/zone'
import { allowed } from '../../modules/offices/guard'
import { pendingCount, updatesView } from '../../modules/updates/service'
import { readMaintenance } from '../../platform/maintenance'
import { ActionButton } from '../_ui/ActionButton'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, Row, Rows, SignedOut } from '../_ui/parts'
import { checkNow, switchAutomatic } from './actions'
import { ApplyForm } from './apply-form'
import { explain } from './messages'
import { formatSize, noteLines } from './stages'
import { UpdateForm } from './update-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Updates'

function Notes({ notes }: { notes: string }) {
  const lines = noteLines(notes)
  return lines.length > 1 ? <ul className="ca-notes">{lines.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p className="ca-notes">{lines[0] ?? 'No notes were published for this version.'}</p>
}

/**
 * /updates: the running version, a newer one if there is one, and the waiting database changes. Needs `updates.manage` (`allowed` decides what to draw; the services check again);
 * anybody else gets SignedOut.
 */
export default async function Updates({ searchParams }: { searchParams: Promise<{ dialog?: string; now?: string }> }) {
  if (!(await allowed('updates.manage'))) return <Members title={TITLE} current="/updates"><PageHeading title={TITLE} /><SignedOut /></Members>
  const zone = await lodgeZone(); const time = (value: string) => dateTimeIn(value, zone)
  const { settings: { channel, automatic }, check, state, running, newer } = await updatesView()
  const { dialog, now } = await searchParams
  const mayApply = await allowed('database.apply') // switching automatic updates on needs it too: the schedule applies database changes
  const waiting = await (mayApply ? pendingCount() : Promise.resolve(0)).catch(() => 0)
  const available = check?.available && newer(check.available.version, running) ? check.available : null
  const checked = check && !check.error
  const brought = now === running && check?.available?.version === running ? check.available : null // the check still holds the notes of the version just installed
  const checkForm = <form action={checkNow}><div className="acts"><ActionButton className="plain" working="Checking…">Check for updates</ActionButton></div></form>
  return <Members title={TITLE} current="/updates">
    <PageHeading title={TITLE} lead={<>Akrogon keeps itself up to date from here. Copies of the records are on the <a href="/backups">Backups page</a>.</>} />
    {now === running && <Notice tone="ok" label="Updated." role="status">Now running Akrogon {running}.{brought && ' What it brings is below.'}</Notice>}
    {readMaintenance()?.state === 'failed' && <Notice tone="bad" label="The database changes stopped part-way." role="alert">The site is closed to visitors and Akrogon will not try again by itself. <a href="/maintenance">Open the maintenance page</a>: it has the backup made before the update and the way to put things right. This notice stays until that is done.</Notice>}
    {state?.state === 'failed' && newer(state.to, running) && <Notice tone="bad" label="Problem:" role="alert">Version {state.to} did not work on this site, so the previous version was put back. Akrogon is still running {running}.</Notice>}
    {check?.error && <Notice tone="bad" label="Problem:" role="alert">The last attempt did not work. {explain(check.error)}</Notice>}
    {brought && <section className="sheet" aria-labelledby="brings"><h2 id="brings">What Akrogon {running} brings</h2><Notes notes={brought.notes} /></section>}
    {waiting > 0 && <section className="sheet" aria-labelledby="hero">
      <h2 id="hero" className="ca-big">The update is installed. {waiting} database change{waiting === 1 ? ' is' : 's are'} waiting.</h2>
      <ApplyForm count={waiting} />
    </section>}
    {channel === 'off' ? <Notice label="Updates are off.">Updates are switched off in the configuration.</Notice>
      : available ? <section className="sheet" aria-labelledby={waiting > 0 ? 'ready' : 'hero'}>
        <h2 id={waiting > 0 ? 'ready' : 'hero'} className={waiting > 0 ? undefined : 'ca-big'}>Akrogon {available.version} is ready.</h2>
        <p className="quiet">You are running {running}.{waiting > 0 && ' Apply the database changes above first if you can: the update makes its backup from the tables as they are.'}</p>
        <Rows>
          <Row name="Released" detail={available.released.slice(0, 10)} />
          {available.bytes ? <Row name="Download" detail={formatSize(available.bytes)} /> : null}
          <Row name="Database" detail={available.changesDatabase ? 'Changes the database. The site closes until you apply the changes, after a checked backup.' : 'No database changes. The site stays open.'} />
        </Rows>
        <h3>What is new</h3>
        <Notes notes={available.notes} />
        <UpdateForm key={available.version} version={available.version} changesDatabase={available.changesDatabase} running={running} open={dialog === 'update'} />
      </section>
      : waiting > 0 ? null : <section className="sheet" aria-labelledby="hero">
        <h2 id="hero" className="ca-big">{checked ? <>Akrogon is up to date. You are running {running}.</> : <>You are running Akrogon {running}.</>}</h2>
        <p className="quiet">{check ? `Last checked ${time(check.at)}.` : 'Akrogon has not looked for a newer version yet.'}</p>
        {checkForm}
      </section>}
    {channel !== 'off' && (automatic || mayApply) && <section className="sheet" aria-labelledby="auto">
      <h2 id="auto">Install updates automatically</h2>
      <p className="quiet">{automatic ? 'On.' : 'Off.'} When on, Akrogon installs each new version by itself, checked once a day. A version that changes the database closes the site for a short time: Akrogon makes a checked backup first, then applies the changes. If anything goes wrong the site stays closed, the backup is kept, and the Administrators are emailed.</p>
      <form action={switchAutomatic}>
        <input type="hidden" name="automatic" value={automatic ? 'off' : 'on'} />
        <div className="acts"><ActionButton className={automatic ? 'plain' : undefined} working="Saving…" asleep={false}>{automatic ? 'Switch off' : 'Switch on'}</ActionButton></div>
      </form>
    </section>}
    <section className="sheet" aria-labelledby="details">
      <details className="how quiet"><summary id="details">Details</summary>
        <Rows>
          <Row name="Version" detail={`Running ${running}`} />
          <Row name="Last checked" detail={check ? `${time(check.at)}.` : 'Not checked yet.'} />
          <Row name="Installing" detail={`${automatic ? 'New versions are installed automatically, including those that change the database.' : 'New versions are installed only when you choose.'}${channel === 'preview' ? ' This site receives test versions.' : ''}`} />
        </Rows>
        {channel !== 'off' && (available || waiting > 0) && checkForm}
      </details>
    </section>
  </Members>
}
