// The History tab of an office: its audit entries as sentences, newest first, by day in the lodge's time zone. Display only; the entries come from workspace().

import { changeLine, sentence } from '../../audit/words'
import { clockIn, heading } from '../../../../platform/zone'
import type { Workspace } from '../../../../modules/workspace/service'

type History = NonNullable<Workspace['history']>

// What was done to this office, newest first, as sentences under the day they happened in the lodge's time zone. The words are the same as on the History page
// (audit/words.ts): one list. Entries are only added, so the earlier ones sit behind "Show more".
/** History tab component. Entries are only ever added, so older ones sit behind 'Show more' (a cursor in the address). */
export function History({ history, officeId, cursor, now, zone }: { history: History; officeId: string; cursor?: string; now: Date; zone: string }) {
  const days: { title: string; entries: History['entries'] }[] = []
  for (const e of history.entries) {
    const title = heading(e.at, now, zone)
    const last = days.at(-1)
    if (last?.title === title) last.entries.push(e); else days.push({ title, entries: [e] })
  }
  return <section aria-labelledby="of-history" className="of-stack">
    <h2 id="of-history">History of this office</h2>
    {history.entries.length === 0 ? <p className="empty">Nothing has been recorded about this office yet.</p> : days.map((d) => <section key={d.title} className="sheet">
      <h3>{d.title}</h3>
      <ul className="of-log">{d.entries.map((e) => <li key={e.id} data-action={e.action}>
        <b>{sentence({ actor: e.actor, kind: e.kind, office: e.office ?? null, action: e.action, changes: e.changes ?? null }).text}</b>
        <span className="quiet">{clockIn(e.at, zone)}{e.office ? `, as ${e.office}` : ''}</span>
        {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, change]) => <li key={name}>{changeLine(name, change)}</li>)}</ul>}
      </li>)}</ul>
    </section>)}
    {history.next && <p><a className="btn plain" href={`/offices/${officeId}?history=${history.next}`}>Show more</a></p>}
    {cursor && <p><a href={`/offices/${officeId}?tab=history`}>Back to the newest</a></p>}
  </section>
}
