import { maintenanceAllowed } from '../../modules/maintenance/access'
import { maintenanceView } from '../../modules/maintenance/service'
import { inMaintenance } from '../../platform/maintenance'
import { apply, cancel, newBackup, signIn } from './actions'
import { ActionForm, SignInForm } from './forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Maintenance' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

// Nothing here needs the database to be healthy, and a stranger sees nothing but the code box.
export default async function Maintenance() {
  if (!inMaintenance()) return <main><h1>Maintenance</h1><p>The site is not in maintenance.</p></main>
  if (!(await maintenanceAllowed())) return <main><h1>Maintenance</h1>
    <p>This site is closed while it is updated. If you look after it, enter the maintenance code. It is in the file <code>shared/maintenance-code.txt</code> on the hosting account, which you can open in the File Manager.</p>
    <SignInForm action={signIn} />
  </main>
  const view = await maintenanceView()
  if (!view) return <main><h1>Maintenance</h1><p>The site is not in maintenance.</p></main>
  const { state: m, backup, pending } = view
  return <main>
    {(m.state === 'preparing' || m.state === 'migrating') && <meta httpEquiv="refresh" content="5" />}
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
        {/* RESTORE (step 6): the guided restore puts its button here, and nothing else on this page needs to change. */}
        <p>Restoring a backup from inside Akrogon comes in the next step of the work, and is not here yet. Until then: download the backup and keep it, leave this site as it is, and write to support@akrogon.org with the code above. Do not delete the files in <code>shared</code>: they stop the changes being run a second time.</p>
      </section>
    </>}
    {m.state === 'restoring' && <p role="status">A restore is under way.</p>}
  </main>
}
