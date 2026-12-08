import { recentEntries } from '../../modules/audit/service'
import { Members } from '../_ui/Members'
import { DataTable, Empty, PageHeading, SignedOut } from '../_ui/parts'

export const dynamic = 'force-dynamic'
const TITLE = 'History'
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }) + ' UTC'
const show = (value: unknown) => (value === null || value === '' ? 'nothing' : String(value))

export default async function Audit() {
  const entries = await recentEntries().catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!entries) return <Members title={TITLE} current="/audit"><PageHeading title={TITLE} /><SignedOut /></Members>
  return <Members title={TITLE} current="/audit">
    <PageHeading title={TITLE} lead={`The newest ${entries.length === 100 ? '100 ' : ''}changes, with the newest first. Entries are only ever added. Someone with direct access to the database could alter them.`} />
    {entries.length === 0 ? <Empty><strong>Nothing has been recorded yet.</strong> Each change to the lodge&rsquo;s records, and each backup or update, is written here as it happens.</Empty> : <section className="sheet">
      <DataTable id="changes" caption="Recorded changes" head={['When', 'Who', 'What', 'Result']}>
        {entries.map((e) => <tr key={e.id}>
          <td>{time(e.at)}</td>
          <td>{e.actor}{e.office ? `, ${e.office}` : ''}</td>
          <td>{e.action} on {e.recordType} {e.recordId}
            {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, { from, to }]) => <li key={name}>{`${name}: ${show(from)} to ${show(to)}`}</li>)}</ul>}
          </td>
          <td>{e.result}</td>
        </tr>)}
      </DataTable>
    </section>}
  </Members>
}
