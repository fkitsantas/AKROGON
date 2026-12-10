import { lodgeZone } from '../../modules/lodge/zone'
import { dateTimeIn } from '../../platform/zone'
import { allowed } from '../../modules/offices/guard'
import { backups, lastRestoreResult } from '../../modules/pilot/backups'
import { Dialog } from '../_ui/Dialog'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, SignedOut } from '../_ui/parts'
import { BackupForm, RestoreForm } from './backup-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Backups'
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : bytes < 2 ** 30 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 2 ** 30).toFixed(1)} GB`

// The window is named by the backup's file, not by its place in the list: a link to it, kept or sent, opens that backup or nothing, even when a newer backup has been made since.
const dialogOf = (name: string) => `restore-${name.replace(/[^A-Za-z0-9_-]/g, '-')}`

/** /backups: the backup kept here, download links and the restore window. Needs `backups.manage` (checked by `allowed`; the services check again); anybody else gets SignedOut. */
export default async function Backups({ searchParams }: { searchParams: Promise<{ dialog?: string }> }) {
  if (!(await allowed('backups.manage'))) return <Members title={TITLE} current="/backups"><PageHeading title={TITLE} /><SignedOut>If you have just restored a backup, every sign-in ended with it, yours too, because the backup replaced the sign-in records: sign in again.</SignedOut></Members>
  const zone = await lodgeZone(); const time = (value: string) => dateTimeIn(value, zone)
  const files = await backups() // newest first
  const last = await lastRestoreResult()
  const { dialog } = await searchParams
  const newest = files[0]
  return <Members title={TITLE} current="/backups">
    <PageHeading title={TITLE} lead="A copy of all the lodge’s records. Only the newest is kept here: a new one replaces it once it is complete and checked, and if making it fails, the current one stays. This is not a safe copy, so download one now and then and keep it away from this site." />
    {last && <Notice tone="info" label="The last restore." role="status">On {time(last.at)} a backup was put back{last.fresh && <>, and the site as it was before is kept as a backup in the list below. Download it if you may need it: later backups replace it</>}.{last.pending?.length ? <> The backup is of an older version, so {last.pending.length} database change{last.pending.length === 1 ? ' is' : 's are'} waiting: they are applied by the Administrator from the <a href="/updates">Updates page</a>, with a backup first, and not by themselves.</> : null}</Notice>}
    {last && <details className="how quiet"><summary>File names of the last restore</summary><p>Put back: <code>{last.restored}</code>{last.fresh && <>. Kept from before: <code>{last.fresh}</code></>}.</p></details>}
    <section className="sheet ca-top" aria-labelledby="make">
      <div>
        <h2 id="make">Last backup</h2>
        {newest ? <p><strong>{time(newest.at)}</strong><span className="quiet">, {size(newest.bytes)}</span></p> : <p>None has been made yet.</p>}
      </div>
      <BackupForm />
    </section>
    <section className="sheet" aria-labelledby="kept">
      <h2 id="kept">Backups kept here ({files.length})</h2>
      {files.length === 0 ? <p className="empty"><strong>No backup has been made yet.</strong> Make the first one now: it takes up to a few minutes.</p> : <ul className="rows">
        {files.map((file) => <li key={file.name} data-file={file.name} className="wrap">
          <span><b>{time(file.at)}</b><span className="quiet">Akrogon {file.version}, {size(file.bytes)}</span>{file.heldBytes > 0 && <span className="quiet">{size(file.heldBytes)} of files removed since are held only by this backup, and are freed when it is replaced.</span>}</span>
          <span className="ca-acts">
            <a className="btn plain" href={`/api/backups/${file.name}`}>Download<span className="sr"> the backup of {time(file.at)}</span></a>
            <Dialog id={dialogOf(file.name)} title={`Restore the backup of ${time(file.at)}?`} opener={`Restore ${time(file.at)}…`} open={dialog === dialogOf(file.name)}>
              <RestoreForm file={file.name} made={time(file.at)} />
            </Dialog>
          </span>
          {file.bundleBytes > 0 && <p className="quiet bundle">
            <a className="btn plain" href={`/api/backups/${file.name}/bundle`}>Download everything (database and files), {size(file.bundleBytes)}</a>
            One file. If the download breaks off, start it again from your download tool’s resume: it carries on where it stopped.
          </p>}
        </li>)}
      </ul>}
    </section>
  </Members>
}
