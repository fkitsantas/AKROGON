import { allowed } from '../../modules/offices/guard'
import { backups, lastRestoreResult } from '../../modules/pilot/backups'
import { Members } from '../_ui/Members'
import { Confirm, Empty, Notice, PageHeading, SignedOut } from '../_ui/parts'
import { BackupForm, RestoreForm } from './backup-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Backups'
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

export default async function Backups() {
  if (!(await allowed('backups.manage'))) return <Members title={TITLE} current="/backups"><PageHeading title={TITLE} /><SignedOut>If you have just restored a backup, every sign-in ended with it, yours too, because the backup replaced the sign-in records: sign in again.</SignedOut></Members>
  const files = await backups()
  const last = await lastRestoreResult()
  return <Members title={TITLE} current="/backups">
    <PageHeading title={TITLE} lead="A backup is a copy of all the lodge’s records. Keep every downloaded file safe, as you would the records themselves. Download one to keep it away from this site. The last three are kept here." />
    {last && <Notice tone="info" label="The last restore." role="status">On {time(last.at)} it put back <code>{last.restored}</code>{last.fresh && <>; the site as it was before is kept as <code>{last.fresh}</code>. Download it if you may need it: later backups replace it</>}.{last.pending?.length ? <> The backup is of an older version, so {last.pending.length} database change{last.pending.length === 1 ? ' is' : 's are'} waiting: they are applied by the Administrator from the <a href="/updates">Updates page</a>, with a backup first, and not by themselves.</> : null}</Notice>}
    <section className="sheet" aria-labelledby="make">
      <h2 id="make">Make a backup</h2>
      <BackupForm />
    </section>
    <section className="sheet" aria-labelledby="kept">
      <h2 id="kept">Backups kept here</h2>
      <Notice tone="warn" label="Before you restore.">Restoring replaces everything in the database with the backup. Everything recorded after the backup was made is lost.</Notice>
      {files.length === 0 ? <Empty><strong>No backups have been made yet.</strong> Use the button above to make the first one.</Empty> : <ul className="rows">
        {files.map((file) => <li key={file.name} data-file={file.name} className="wrap">
          <span><b><a href={`/api/backups/${file.name}`}>{time(file.at)}</a></b><span className="quiet">Akrogon {file.version}, {size(file.bytes)}</span></span>
          <Confirm summary="Restore this backup…"><RestoreForm file={file.name} made={time(file.at)} /></Confirm>
        </li>)}
      </ul>}
    </section>
  </Members>
}
