import type { Workspace } from '../../../modules/workspace/service'
import { clock, heading, sentence, show } from '../words'

type History = NonNullable<Workspace['history']>

// What was done to this office, newest first, as sentences under the day they happened. Entries are only added, so the earlier ones sit behind "Show more".
export function History({ history, officeId, cursor, now }: { history: History; officeId: string; cursor?: string; now: Date }) {
  const days: { title: string; entries: History['entries'] }[] = []
  for (const e of history.entries) {
    const title = heading(e.at, now)
    const last = days.at(-1)
    if (last?.title === title) last.entries.push(e); else days.push({ title, entries: [e] })
  }
  return <section aria-labelledby="of-history" className="of-stack">
    <h2 id="of-history">History of this office</h2>
    {history.entries.length === 0 ? <p className="empty">Nothing has been recorded about this office yet.</p> : days.map((d) => <section key={d.title} className="sheet">
      <h3>{d.title}</h3>
      <ul className="of-log">{d.entries.map((e) => <li key={e.id} data-action={e.action}>
        <b>{sentence(e.action, e.changes)}</b>
        <span className="quiet">By {e.actor}{e.office ? ` (${e.office})` : ''}, {clock(e.at)}</span>
        {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, { from, to }]) => <li key={name}>{`${name}: ${show(from)} to ${show(to)}`}</li>)}</ul>}
      </li>)}</ul>
    </section>)}
    {history.next && <p><a className="btn plain" href={`/offices/${officeId}?history=${history.next}`}>Show more</a></p>}
    {cursor && <p><a href={`/offices/${officeId}?tab=history`}>Back to the newest</a></p>}
  </section>
}
