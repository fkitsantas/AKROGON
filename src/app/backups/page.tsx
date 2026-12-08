import { allowed } from '../../modules/offices/guard'
import { backups, lastRestoreResult } from '../../modules/pilot/backups'
import { BackupForm, RestoreForm } from './backup-form'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Backups' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

export default async function Backups() {
  if (!(await allowed('backups.manage'))) return <main><h1>Backups</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page. If you have just restored a backup, every sign-in ended with it, yours too, because the backup replaced the sign-in records: sign in again.</p></main>
  const files = await backups()
  const last = await lastRestoreResult()
  return <main>
    <h1>Backups</h1>
    <p>A backup is a copy of all the lodge&apos;s records. Keep every downloaded file safe, as you would the records themselves. Download one to keep it away from this site. The last three are kept here.</p>
    <p><strong>Restoring replaces everything in the database with the backup. Everything recorded after the backup was made is lost.</strong> Before it does, Akrogon makes a fresh backup of the site as it is now and keeps it, and the site is closed to visitors while it works.</p>
    {last && <p role="status">The last restore, on {time(last.at)}, put back <code>{last.restored}</code>{last.fresh && <>; the site as it was before is kept as <code>{last.fresh}</code>. Download it if you may need it: later backups replace it</>}.{last.pending?.length ? <> The backup is of an older version, so {last.pending.length} database change{last.pending.length === 1 ? ' is' : 's are'} waiting: they are applied by the Administrator from the <a href="/updates">Updates page</a>, with a backup first, and not by themselves.</> : null}</p>}
    <BackupForm />
    {files.length === 0 ? <p>No backups have been made yet.</p> : <ul>
      {files.map((file) => <li key={file.name} data-file={file.name}>
        <a href={`/api/backups/${file.name}`}>{time(file.at)}</a>, Akrogon {file.version}, {size(file.bytes)}.
        <RestoreForm file={file.name} />
      </li>)}
    </ul>}
    <p><a href="/pilot">Pilot</a> · <a href="/updates">Updates</a></p>
  </main>
}
