// The History page: every recorded change of one body, newest first, narrowed by person, office, kind and days on the server.
// Who may see it: audit.view in the body, checked by historyPage; anyone refused sees the signed-out page. Entries are only read here, never changed.

import { KINDS } from '../../../modules/audit/kinds'
import { historyPage, type HistoryFilter } from '../../../modules/audit/service'
import { Fold } from '../../_ui/Fold'
import { bodyFrom, hrefIn } from '../../_ui/body'
import { Empty, Field, PageHeading, SignedOut } from '../../_ui/parts'
import { clockIn, dayKey, heading, longDay } from '../../../platform/zone'
import { changeLine, sentence } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'History'
const PAGE = 30
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? ''
// Days and times are the lodge's own (its time zone setting), also across the change of the clocks.
function dayName(day: string, zone: string): string {
  const long = longDay(day), when = heading(`${day}T12:00:00Z`, new Date(), zone)
  return when === 'Today' || when === 'Yesterday' ? `${when}, ${long}` : long
}

// The history, newest first, narrowed on the server (the history is long). It is one list for every width. Each entry is a sentence; the code, the record and the
// result are in a fold for whoever helps with a problem.
/**
 * The History page (`/audit`): the lodge's changes, newest first, filtered on the server. Permission: `audit.view`, checked by historyPage();
 * a person without it sees the sign-in page. Filters are read from the URL; an invalid one is ignored, never an error.
 */
export default async function Audit({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const body = await bodyFrom(searchParams)
  const here = hrefIn('/audit', body)
  const filter: HistoryFilter = { person: first(query.person), office: first(query.office), kind: first(query.kind), from: first(query.from), to: first(query.to), cursor: first(query.cursor) }
  const page = await historyPage(body, filter, PAGE).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!page) return <><PageHeading title={TITLE} /><SignedOut /></>
  const narrowed = !!(filter.person || filter.office || filter.kind || filter.from || filter.to)
  const active = [filter.person, filter.office, filter.kind, filter.from, filter.to].filter(Boolean).length
  const more = new URLSearchParams(Object.entries({ person: filter.person, office: filter.office, kind: filter.kind, from: filter.from, to: filter.to, cursor: page.next, body: body === 'lodge' ? undefined : body }).filter((pair): pair is [string, string] => !!pair[1]))
  const days = [...new Set(page.entries.map((e) => dayKey(e.at, page.zone)))]
  return <>
    <PageHeading title={TITLE} lead={`What was changed in the ${body}'s records, by whom and when, newest first.`} />
    <section className="sheet" aria-labelledby="narrow">
      <h2 id="narrow">Find a change</h2>
      <Fold summary={`Filters${active ? ` (${active} on)` : ''}`} closed={!active}>
      <form method="get" action="/audit" className="ho-find">
        {body !== 'lodge' && <input type="hidden" name="body" value={body} />}
        <Field label="Person"><input type="text" name="person" defaultValue={filter.person} maxLength={120} autoComplete="off" /></Field>
        <Field label="Office"><input type="text" name="office" defaultValue={filter.office} maxLength={120} autoComplete="off" /></Field>
        <Field label="Kind of change"><select name="kind" defaultValue={filter.kind}><option value="">Every kind</option>{Object.entries(KINDS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="From the day"><input type="date" name="from" defaultValue={filter.from} /></Field>
        <Field label="To the day"><input type="date" name="to" defaultValue={filter.to} /></Field>
        <div className="acts"><button>Show the list</button>{narrowed && <a href={here}>Clear the filters</a>}</div>
      </form>
      </Fold>
      <p role="status" className="quiet">{page.entries.length === 0 ? (narrowed ? 'No change matches. Clear the filters.' : '') : `${page.entries.length} ${page.entries.length === 1 ? 'change' : 'changes'} shown${page.next ? ', and older ones follow' : ''}.`}</p>
    </section>
    {page.entries.length === 0 ? <Empty>{narrowed ? <><strong>No change matches.</strong> Try fewer filters, or <a href={here}>clear them</a>.</> : <><strong>Nothing has been recorded yet.</strong> Each change to the {body}&rsquo;s records, and each backup or update, is written here as it happens.</>}</Empty> : days.map((day, d) => <section className="sheet" key={day} aria-labelledby={`day-${d}`}>
      <h2 id={`day-${d}`}>{dayName(day, page.zone)}</h2>
      <ul className="rows">{page.entries.filter((e) => dayKey(e.at, page.zone) === day).map((e) => {
        const said = sentence({ ...e, office: e.office ?? null, changes: e.changes ?? null })
        return <li key={e.id} className="ho-entry">
          <b>{said.text}</b>
          <span className="quiet">{`${clockIn(e.at, page.zone)}${e.office ? `, as ${e.office}` : ''}${e.result === 'success' ? '' : `, result: ${e.result}`}`}</span>
          {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, change]) => <li key={name}>{changeLine(name, change, e.action.startsWith('lodge.settings') && e.recordId === '2' ? 'chapter' : 'lodge')}</li>)}</ul>}
          <details className="how quiet"><summary>Technical detail</summary>
            <p>{`Recorded as ${e.action}, on ${e.recordType} ${e.recordId}. Done by ${e.actor}${e.office ? `, ${e.office}` : ''}.`}</p>
          </details>
        </li>
      })}</ul>
    </section>)}
    {page.next && <p><a className="btn plain" href={`/audit?${more}`}>Show older changes</a></p>}
    <details className="how sheet"><summary>How far can this list be trusted?</summary>
      <p>Entries are only added, never changed here. Someone who can open the database directly could still change them.</p>
    </details>
  </>
}
