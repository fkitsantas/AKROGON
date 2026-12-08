import { Solo } from '../_ui/Solo'
import { maintenanceAllowed } from '../../modules/maintenance/access'
import { maintenanceView } from '../../modules/maintenance/service'
import { inMaintenance, stale } from '../../platform/maintenance'
import { canStartOver } from '../../platform/recovery'
import { apply, cancel, newBackup, restore, restoreFreshAction, signIn, startOverAction } from './actions'
import { ActionForm, SignInForm } from './forms'
import { explain } from './messages'

export const dynamic = 'force-dynamic'

const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const PHASES: Record<string, string> = {
  checked: 'The backup was checked. Nothing has been removed yet.', dropping: 'Removing the current tables.', dropped: 'The current tables are removed.',
  rebuilt: 'The tables are built again.', loading: 'Putting the records back.', loaded: 'The records are back. Finishing.',
}
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

// Nothing here needs the database to be healthy, and a stranger sees nothing but the code box.
export default async function Maintenance() {
  if (!inMaintenance()) return <Solo title="Maintenance"><h1>Maintenance</h1><p>The site is not in maintenance.</p></Solo>
  if (!(await maintenanceAllowed())) return <Solo title="Maintenance"><h1>Maintenance</h1>
    <p>This site is closed while it is updated. If you look after it, enter the maintenance code. It is in the file <code>shared/maintenance-code.txt</code> on the hosting account, which you can open in the File Manager.</p>
    <SignInForm action={signIn} />
  </Solo>
  const view = await maintenanceView()
  if (!view) return <Solo title="Maintenance"><h1>Maintenance</h1><p>The site is not in maintenance.</p></Solo>
  const { state: m, backup, fresh, chosen, pending } = view
  const r = m.restore
  const running = m.state === 'restoring' && !!r?.active && !stale(m) // a live run: the page follows it
  const download = (file: { name: string; at: string; bytes: number } | null, what: string) => file && <p>The backup {what} was made on {time(file.at)} ({size(file.bytes)}). <a href={`/maintenance/backup/${file.name}`}>Download it</a> and keep it.</p>
  return <Solo title="Maintenance">
    {(m.state === 'preparing' || m.state === 'migrating' || running) && <meta httpEquiv="refresh" content="5" />}
    <h1>Maintenance</h1>
    <p>This site is running Akrogon <strong>{view.version}</strong>. Visitors see a page asking them to come back later.</p>
    {m.state === 'preparing' && <p role="status">A backup is being made. This page reloads by itself. If it stays like this for more than a few minutes, the work was stopped: reload, and try the update again.</p>}
    {m.state === 'prepared' && <>
      <h2>Ready to apply the database changes</h2>
      {backup ? <p>A backup was made and checked on {time(backup.at)} ({size(backup.bytes)}). <a href={`/maintenance/backup/${backup.name}`}>Download it</a> and keep it safe, as you would the records themselves.</p>
        : <p>The database was empty, so there is nothing to back up.</p>}
      <p>{pending === null ? 'The database could not be reached.' : `${pending.length} database change${pending.length === 1 ? '' : 's'} waiting.`}</p>
      <ActionForm action={apply} label="Apply the database changes" busyLabel="Applying…" />
      {backup && <ActionForm action={newBackup} label="Make a new backup first" busyLabel="Making the backup…" />}
      {m.from && m.from !== m.to && <ActionForm action={cancel} label={`Go back to version ${m.from}`} busyLabel="Going back…" />}
    </>}
    {m.state === 'migrating' && <>
      <h2>Applying the database changes</h2>
      <p role="status">Working on <code>{m.migration}</code>. {m.completed.length} finished. This page reloads by itself. If nothing moves for two minutes, the work was stopped, and this page will say so.</p>
    </>}
    {m.state === 'failed' && <>
      <h2 role="alert">A database change did not finish</h2>
      <p>The change <code>{m.migration ?? 'unknown'}</code>{m.failure && <> stopped with the code <code>{m.failure}</code></>}. The database may be partly changed. <strong>It must not be changed again</strong>, so Akrogon will not try again by itself.</p>
      {backup ? <p>Your records are safe in the backup made before this update, on {time(backup.at)}. <a href={`/maintenance/backup/${backup.name}`}>Download it</a> and keep it.</p>
        : <p>No backup was made, because the database was empty before this update.</p>}
      <section aria-labelledby="restore" data-restore-here>
        <h3 id="restore">Restoring</h3>
        {r?.error && <p role="status">The last try stopped. {explain(r.error)}</p>}
        {backup ? <>
          <p>Restoring puts back the backup made on {time(backup.at)}{m.from && m.from !== m.to ? <> and goes back to Akrogon <strong>{m.from}</strong></> : null}. <strong>Everything recorded after {time(backup.at)} is lost.</strong> The site stays closed until it has finished, which can take a few minutes. You can leave this page and come back to it.</p>
          <ActionForm action={restore} label="Restore the backup" busyLabel="Restoring…" />
        </> : canStartOver(m) ? <>
          <p>This was the first installation, so there is no backup, and nothing was in the database before it. You can remove what Akrogon made in the database (only its own tables) and start again. Tables of other programs are never touched.</p>
          <ActionForm action={startOverAction} label="Remove the Akrogon tables and start again" busyLabel="Removing…" />
        </> : <p>The backup this update made cannot be found, so nothing can be restored from here. Do not delete the files in <code>shared</code>, and write to support@akrogon.org.</p>}
      </section>
    </>}
    {m.state === 'restoring' && <section aria-labelledby="restoring">
      <h2 id="restoring">Restoring</h2>
      {running ? <p role="status">{r?.kind === 'reset' ? 'Removing the tables.' : 'Putting the backup back.'} {PHASES[r?.phase ?? ''] ?? 'Starting.'} This page reloads by itself. Visitors cannot use the site until it has finished.</p> : <>
        <p role="alert"><strong>The restore stopped before it finished.</strong> {r?.loaded ? 'The records are back; only the last steps are left.' : r?.changed ? 'The database may be empty or only partly built, so the site stays closed.' : 'The database was not changed.'}</p>
        {r?.error && <p role="status">{explain(r.error)}</p>}
        <ActionForm action={restore} label="Run it again" busyLabel="Running…" />
        {r?.fresh && m.backup !== r.fresh && !r.loaded && <ActionForm action={restoreFreshAction} label="Restore the backup made just before instead" busyLabel="Restoring…" />}
      </>}
      {r?.chosen && <>{download(chosen, 'you chose')}{download(fresh, 'of the site as it was just before this restore')}</>}
      {!r?.chosen && download(backup, 'made before this update')}
    </section>}
  </Solo>
}
