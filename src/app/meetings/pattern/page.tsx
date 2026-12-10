// Page that makes a season of meetings from a pattern (for example the third Friday of four named months), and shows the list before anything is saved.
// Who may use it: meetings.edit in the body; previewPattern and createFromPattern check it again. Nothing is saved until the ticked list is posted.

import { currentPerson } from '../../../modules/auth/session'
import { lodgeZone } from '../../../modules/lodge/zone'
import { previewPattern } from '../../../modules/meetings/service'
import { dayKey, clockIn, longDay } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { DataTable, Field, LinkButton, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { savePatternAction } from '../actions'
import { calendarsOf, chosenBody } from '../me'
import { BodySwitch, Warnings } from '../parts'
import { MONTHS, NTH, patternOf, WEEKDAYS } from '../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Make a season'
type Search = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : [])

// The pattern of a season, with what it makes shown BEFORE anything is saved. Show is a GET (the pattern is in the address, so it can be corrected and shown
// again); Save is a POST that carries the pattern and the days ticked, and the server works the list out again.
/** The season page (Server Component). */
export default async function Pattern({ searchParams }: { searchParams: Promise<Search> }) {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  const q = await searchParams
  const { edit } = await calendarsOf()
  const body = chosenBody(one(q.body), edit)
  if (!body) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} back={<a href="/meetings">The calendar</a>} /><Notice label="Not for you.">Only an office that plans meetings can make a season. Ask the Secretary, or the Administrator if you should.</Notice></Members>
  const zone = await lodgeZone(), today = dayKey(new Date(), zone)
  const shown = one(q.show) === '1'
  const p = patternOf((n) => one(q[n]), (n) => many(q[n]))
  const picked = p.months.length ? p.months : ['9', '11', '1', '3']
  const startYear = p.startYear || String(Number(today.slice(5, 7)) >= 9 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1)
  let list: Awaited<ReturnType<typeof previewPattern>> | null = null, problem: string | null = null
  if (shown) {
    try { list = await previewPattern(body, { ...p, months: picked, startYear }) } catch (error) {
      const code = (error as { code?: string; message?: string }).code ?? (error as Error).message
      if (code !== 'BAD_INPUT' && code !== 'FORBIDDEN') console.error('Meetings failed:', code)
      problem = code === 'BAD_INPUT' ? 'Please check the pattern: choose at least one month, and write the year and both times.' : 'The pattern cannot be shown at the moment. Try again in a minute.'
    }
  }
  const hidden = <>
    <input type="hidden" name="body" value={body} /><input type="hidden" name="nth" value={p.nth} /><input type="hidden" name="weekday" value={p.weekday} />
    {picked.map((m) => <input key={m} type="hidden" name="months" value={m} />)}
    <input type="hidden" name="startYear" value={startYear} /><input type="hidden" name="firstMonth" value={p.firstMonth} /><input type="hidden" name="start" value={p.start} /><input type="hidden" name="end" value={p.end} />
  </>
  return <Members title={TITLE} current="/meetings">
    <PageHeading title={`${TITLE} for the ${body}`} back={<a href={`/meetings?body=${body}`}>The calendar</a>} lead="A season starts at its first month (September is usual) and runs twelve months. Say when the meetings fall, such as the third Friday of September, November, January and March, and see the meetings before anything is saved." />
    <BodySwitch bodies={edit} current={body} path="/meetings/pattern" />
    <form method="get" className="sheet">
      <input type="hidden" name="body" value={body} /><input type="hidden" name="show" value="1" />
      <div className="form">
        <p className="quiet">Times are in {zone}, the lodge&rsquo;s own time.</p>
        <Field label="Which one in the month"><select name="nth" defaultValue={p.nth}>{NTH.map(([v, w]) => <option key={v} value={v}>{w}</option>)}</select></Field>
        <Field label="On which day of the week"><select name="weekday" defaultValue={p.weekday}>{[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}</select></Field>
        <fieldset><legend>In which months</legend><div className="pick">{MONTHS.map((m, i) => <label key={m}><input type="checkbox" name="months" value={i + 1} defaultChecked={picked.includes(String(i + 1))} />{m}</label>)}</div></fieldset>
        <Field label="The season starts in" hint="The year of its first month, for example 2026 for September 2026 to August 2027."><input name="startYear" type="number" min={2000} max={2199} required defaultValue={startYear} /></Field>
        <Field label="First month of the season" hint="Months before it fall in the next year."><select name="firstMonth" defaultValue={p.firstMonth}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
        <Field label="Starts"><input name="start" type="time" required defaultValue={p.start} /></Field>
        <Field label="Ends" hint="An end before the start is on the next day."><input name="end" type="time" required defaultValue={p.end} /></Field>
      </div>
      <div className="acts"><button>Show the meetings</button></div>
    </form>
    {problem && <Notice tone="bad" label="Problem:" role="alert">{problem}</Notice>}
    {list && !list.length && <Notice label="No meetings.">That pattern makes no meeting in this season, for example a fifth Friday in a month that has four. Change the pattern and show it again.</Notice>}
    {list && list.length > 0 && <Sheet title={`These ${list.length} meetings`} id="found">
      <p>Nothing is saved yet. Untick a meeting to leave it out. A meeting that is already on the calendar is left alone.</p>
      <ActionForm action={savePatternAction} label="Save the ticked meetings" working="Saving…">
        {hidden}<input type="hidden" name="days" value={list.map((o) => o.day).join(',')} />
        <DataTable id="found-t" caption="The meetings this pattern makes" head={['Add', 'Day', 'Time', 'Notes']}>
          {list.map((o) => <tr key={o.day}>
            <td><input type="checkbox" name="keep" value={o.day} id={`k-${o.day}`} defaultChecked={!o.exists && !o.problems.length} disabled={o.exists || o.problems.length > 0} aria-label={`Add ${longDay(o.day)}`} /></td>
            <td>{longDay(o.day)}</td><td>{clockIn(o.startsAt, zone)} to {clockIn(o.endsAt, zone)}</td>
            <td>{o.exists && <span className="state">Already on the calendar</span>}{o.problems.map((t) => <span key={t} className="state warn">{t}</span>)}<Warnings list={o.warnings} /></td>
          </tr>)}
        </DataTable>
      </ActionForm>
    </Sheet>}
    <p><LinkButton plain href={`/meetings?body=${body}`}>Back to the calendar</LinkButton></p>
  </Members>
}
