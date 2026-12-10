import { lodgeZone } from '../../modules/lodge/zone'
import { dateTimeIn } from '../../platform/zone'
import { Solo } from '../_ui/Solo'
import { StatusPoll } from '../_ui/StatusPoll'
import { Stepper } from '../_ui/Stepper'
import { LinkButton } from '../_ui/parts'
import { maintenanceAllowed } from '../../modules/maintenance/access'
import { maintenanceView } from '../../modules/maintenance/service'
import { inMaintenance, stale } from '../../platform/maintenance'
import { canStartOver } from '../../platform/recovery'
import { apply, cancel, newBackup, restore, restoreFreshAction, signIn, startOverAction } from './actions'
import { ActionForm, SignInForm } from './forms'
import { explain, PHASES } from './messages'

export const dynamic = 'force-dynamic'

const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`
const STEPS = ['Backup', 'Database changes', 'Done'] as const
const AT: Record<string, number> = { preparing: 1, prepared: 2, migrating: 2 }

// Following a run: the page asks the status address and moves on by itself when the state changes, without reloading (so the reader's place is kept).
// Without script a reload every 20 seconds does it, and a link beside it stops that.
function Follow({ at, label, hold }: { at: string; label: string; hold: boolean }) {
  return <>
    <StatusPoll url={`/maintenance/status?at=${at}`} label={label} doneHref="/maintenance" />
    <noscript>{hold ? <p>Reloading is stopped. <a href="/maintenance">Reload now</a></p> : <>
      <meta httpEquiv="refresh" content="20" />
      <p>This page reloads every 20 seconds. <a href="/maintenance?hold=1">Stop reloading</a></p>
    </>}</noscript>
  </>
}

const Closed = ({ children, title = 'Maintenance' }: { children?: React.ReactNode; title?: string }) => <Solo title="Maintenance"><h1>{title}</h1>{children}</Solo>
const NEXT: Record<string, string> = { preparing: 'You apply the database changes, here, with one button.', prepared: 'The database changes are applied and the site opens again by itself.', migrating: 'The site opens again by itself, and the Updates page shows what is new.' }
// The headline says where things stand, not only where the person is.
const HEAD: Record<string, string> = { preparing: 'Updating: making a backup', prepared: 'Updating: ready for the database changes', migrating: 'Updating: applying the database changes', failed: 'The update stopped and needs the Administrator', restoring: 'Restoring the records' }

// Nothing here needs the database to be healthy, and a stranger sees nothing but the code box.
/**
 * /maintenance: the page of a closed site (an update or a restore under way, or failed). A stranger sees only the code box; with the maintenance code's session it shows where things stand and
 * the next step. Each action checks that session again in its service.
 */
export default async function Maintenance({ searchParams }: { searchParams: Promise<{ hold?: string }> }) {
  const zone = await lodgeZone(); const time = (value: string) => dateTimeIn(value, zone)
  const open = <Closed title="The site is open again"><p>Nothing needs doing here.</p><div className="acts"><LinkButton href="/">Go to Home</LinkButton></div></Closed>
  if (!inMaintenance()) return open
  if (!(await maintenanceAllowed())) return <Closed>
    <p>This site is closed for now while it is being updated or a problem is put right. If you look after it, enter the maintenance code to carry on.</p>
    <SignInForm action={signIn} />
    <details className="how quiet"><summary>Where is the code?</summary>
      <p>It is in the file <code>shared/maintenance-code.txt</code> on the hosting account. Open the File Manager in your hosting control panel to read it.</p>
    </details>
  </Closed>
  const view = await maintenanceView()
  if (!view) return open
  const hold = (await searchParams).hold === '1'
  const { state: m, backup, fresh, chosen, pending } = view
  const r = m.restore
  const running = m.state === 'restoring' && !!r?.active && !stale(m) // a live run: the page follows it
  const download = (file: { name: string; at: string; bytes: number } | null, what: string) => file && <div className="ca-dl"><p>The backup {what} was made on {time(file.at)} ({size(file.bytes)}). Keep it as safe as the records themselves.</p><a className="btn plain" href={`/maintenance/backup/${file.name}`}>Download the backup</a></div>
  const alive = !stale(m) // the status address answers by the same rule, so a page that is drawn following never loops
  const stopped = <p role="alert"><strong>Nothing has moved for two minutes.</strong> The work may have been stopped. <a href="/maintenance">Reload this page</a> to see where things stand.</p>
  const support = (what: string) => <details className="how quiet"><summary>Details for support</summary><p>{what}</p></details>
  return <Solo title="Maintenance">
    <h1>{HEAD[m.state] ?? 'Maintenance'}</h1>
    <p className="quiet">Running Akrogon <strong>{view.version}</strong>. Visitors see a page asking them to come back later.</p>
    {AT[m.state] && <Stepper names={STEPS} at={AT[m.state]} line label="Steps of this update" />}
    {NEXT[m.state] && <p className="quiet"><b>Next:</b> {NEXT[m.state]}</p>}
    {m.state === 'preparing' && <>
      <p>Akrogon is making a checked copy of all the records before it changes anything. This can take a few minutes. <strong>Nothing has been changed yet</strong>, and it is safe to leave this page.</p>
      {alive ? <Follow at="preparing" label="Making a checked backup" hold={hold} /> : stopped}
    </>}
    {m.state === 'prepared' && <>
      {backup ? download(backup, 'made and checked before this update') : <p>The database was empty, so there is nothing to back up.</p>}
      <p>{pending === null ? 'The database could not be reached just now.' : `${pending.length} database change${pending.length === 1 ? '' : 's'} waiting.`} How long it takes depends on how many there are and how big the records are. The site opens again by itself when they are done. If one fails, this page says so and offers the backup.</p>
      <ActionForm action={apply} label="Apply the database changes" busyLabel="Applying…" />
      {backup && <>
        <p className="quiet">Records changed since that backup? Make a new one first.</p>
        <ActionForm action={newBackup} label="Make a new backup first" busyLabel="Making the backup…" tone="plain" />
      </>}
      {m.from && m.from !== m.to && <details className="how quiet ca-back">
        <summary>Go back to version {m.from}</summary>
        <p>The update is undone and the site opens with version {m.from}. No database change has been made yet, so nothing in the records is lost.</p>
        <ActionForm action={cancel} label={`Go back to version ${m.from}`} busyLabel="Going back…" tone="danger" />
      </details>}
    </>}
    {m.state === 'migrating' && <>
      <p>You may leave this page and come back. Please do not restart the site. If nothing moves for two minutes, the work was stopped, and this page will say so.</p>
      {alive ? <Follow at="migrating" label="Applying the database changes" hold={hold} /> : stopped}
      {support(`Working on ${m.migration}. ${m.completed.length} finished.`)}
    </>}
    {m.state === 'failed' && <>
      <p role="alert">A database change did not finish. The database may be partly changed, so <strong>Akrogon will not try that change again by itself</strong>: that could damage the records further.</p>
      {backup ? <p><strong>Your records are safe in the backup made before this update</strong>, on {time(backup.at)}.</p>
        : <p>No backup was made, because the database was empty before this update.</p>}
      <section aria-labelledby="restore" data-restore-here>
        <h3 id="restore">Put it right</h3>
        {r?.error && <p role="status">The last try stopped. {explain(r.error)}</p>}
        {backup ? <ol className="ca-todo">
          <li><strong>Download the backup</strong> and keep it. {download(backup, 'made before this update')}</li>
          <li><strong>Restore the backup.</strong> It puts back the backup made on {time(backup.at)}{m.from && m.from !== m.to ? <> and goes back to Akrogon <strong>{m.from}</strong></> : null}. <strong>Everything recorded after {time(backup.at)} is lost.</strong> The site stays closed until it has finished, which can take a few minutes. You can leave this page and come back to it.
            <ActionForm action={restore} label="Restore the backup" busyLabel="Restoring…" tone="danger" lost={<>I understand that everything recorded after {time(backup.at)} is lost.</>} />
          </li>
        </ol> : canStartOver(m) ? <>
          <p>This was the first installation, so there is no backup, and nothing was in the database before it. You can remove what Akrogon made in the database (only its own tables) and start again. Tables of other programs are never touched.</p>
          <ActionForm action={startOverAction} label="Remove the Akrogon tables and start again" busyLabel="Removing…" tone="danger" lost={<>I understand that every table Akrogon made is removed and setup starts again.</>} />
        </> : <p>The backup this update made cannot be found, so nothing can be restored from here. Do not delete the files in <code>shared</code>, and write to support@akrogon.org.</p>}
      </section>
      {support(`The change that stopped: ${m.migration ?? 'unknown'}${m.failure ? `, with the code ${m.failure}` : ''}.`)}
    </>}
    {m.state === 'restoring' && <section aria-label="Restoring">
      {running ? <>
        <p>Visitors cannot use the site until it has finished. You can leave this page and come back to it.</p>
        <noscript><p>{r?.kind === 'reset' ? 'Removing the tables.' : 'Putting the backup back.'} {PHASES[r?.phase ?? ''] ?? 'Starting.'}</p></noscript>
        <Follow at="restoring" label={r?.kind === 'reset' ? 'Removing the tables' : 'Putting the backup back'} hold={hold} />
      </> : <>
        <p role="alert"><strong>The restore stopped before it finished.</strong> {r?.loaded ? 'The records are back; only the last steps are left.' : r?.changed ? 'The database may be empty or only partly built, so the site stays closed.' : 'The database was not changed.'}</p>
        {r?.error && <p role="status">{explain(r.error)}</p>}
        <ActionForm action={restore} label="Run it again" busyLabel="Running…" />
        {r?.fresh && m.backup !== r.fresh && !r.loaded && <ActionForm action={restoreFreshAction} label="Restore the backup made just before instead" busyLabel="Restoring…" tone="plain" lost={<>I understand that this puts back the site as it was just before this restore, not the backup I chose.</>} />}
      </>}
      {r?.chosen && <>{download(chosen, 'you chose')}{download(fresh, 'of the site as it was just before this restore')}</>}
      {!r?.chosen && download(backup, 'made before this update')}
    </section>}
  </Solo>
}
