import { recentEntries } from '../../modules/audit/service'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'History' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }) + ' UTC'
const show = (value: unknown) => (value === null || value === '' ? 'nothing' : String(value))

export default async function Audit() {
  const entries = await recentEntries().catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!entries) return <main><h1>History</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></main>
  return <main>
    <h1>History</h1>
    <p>The newest {entries.length === 100 ? '100 ' : ''}changes, with the newest first. Entries are only ever added. Someone with direct access to the database could alter them.</p>
    {entries.length === 0 ? <p>Nothing has been recorded yet.</p> : <table>
      <caption>Recorded changes</caption>
      <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Result</th></tr></thead>
      <tbody>{entries.map((e) => <tr key={e.id}>
        <td>{time(e.at)}</td>
        <td>{e.actor}{e.office ? `, ${e.office}` : ''}</td>
        <td>{e.action} on {e.recordType} {e.recordId}
          {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, { from, to }]) => <li key={name}>{`${name}: ${show(from)} to ${show(to)}`}</li>)}</ul>}
        </td>
        <td>{e.result}</td>
      </tr>)}</tbody>
    </table>}
    <p><a href="/pilot">Pilot</a> · <a href="/settings">Settings</a></p>
  </main>
}
