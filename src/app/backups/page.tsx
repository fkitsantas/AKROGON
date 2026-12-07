import { allowed } from '../../modules/pilot/access'
import { backups } from '../../modules/pilot/backups'
import { BackupForm } from './backup-form'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Backups' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

export default async function Backups() {
  if (!(await allowed())) return <main><h1>Backups</h1><p><a href="/pilot">Sign in first</a>, then come back to this page.</p></main>
  const files = await backups()
  return <main>
    <h1>Backups</h1>
    <p>A backup is a copy of all the lodge&apos;s records. Keep every downloaded file safe, as you would the records themselves. Akrogon cannot yet restore a backup from inside itself, so download one to keep it away from this site. The last three are kept here.</p>
    <BackupForm />
    {files.length === 0 ? <p>No backups have been made yet.</p> : <ul>
      {files.map((file) => <li key={file.name} data-file={file.name} data-state={file.ok ? 'ok' : 'damaged'}>
        <a href={`/api/backups/${file.name}`}>{time(file.at)}</a>, Akrogon {file.version}, {size(file.bytes)}.
        {file.ok ? ' Checked.' : <strong role="alert"> This file is damaged and cannot be used.</strong>}
      </li>)}
    </ul>}
    <p><a href="/pilot">Pilot</a> · <a href="/updates">Updates</a></p>
  </main>
}
