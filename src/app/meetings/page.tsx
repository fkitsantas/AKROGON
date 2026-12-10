// The calendar of one body: coming up, month by month, or earlier meetings.
// Who may see it: meetings.view in the body. calendarsOf decides which calendars are offered and listMeetings checks the permission again; this page only renders.
// Adding is offered only with meetings.edit, and the actions check it again.

import { currentPerson } from '../../modules/auth/session'
import { lodgeZone } from '../../modules/lodge/zone'
import { listMeetings, type MeetingView } from '../../modules/meetings/service'
import { clockIn, dayKey, longDay } from '../../platform/zone'
import { Members } from '../_ui/Members'
import { DataTable, Empty, LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { monthName, monthParam, nextMonthStart, shiftMonth, weeksOf } from './calendar'
import { calendarsOf, chosenBody } from './me'
import { BodySwitch, Warnings } from './parts'
import { BODY_WORDS, KIND_WORDS, STATUS_WORDS, WEEKDAYS } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Meetings'
type Search = { body?: string; view?: string; m?: string }

const nameOf = (m: MeetingView) => m.title ?? KIND_WORDS[m.kind] ?? 'Meeting'
const when = (m: MeetingView) => `${clockIn(m.startsAt, m.zone)} to ${clockIn(m.endsAt, m.zone)}`

/** The calendar page (Server Component). `?view=` is list, month or earlier; `?m=` is the month shown. */
export default async function Meetings({ searchParams }: { searchParams: Promise<Search> }) {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  const q = await searchParams
  const { view, edit } = await calendarsOf()
  const body = chosenBody(q.body, view)
  if (!body) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><Notice label="Not for you.">The calendar is shown to the offices that plan meetings. Ask the Secretary if you should be able to see it.</Notice></Members>
  const zone = await lodgeZone(), today = dayKey(new Date(), zone)
  const mode = q.view === 'month' ? 'month' : q.view === 'earlier' ? 'earlier' : 'list'
  const month = monthParam(q.m, today.slice(0, 7))
  let rows: MeetingView[] | null = null, broken = false
  try {
    rows = await listMeetings(body, mode === 'month' ? { from: `${month}-01`, to: nextMonthStart(month) } : mode === 'earlier' ? { to: today } : { from: today })
  } catch (error) { if ((error as Error).message !== 'FORBIDDEN') { broken = true; console.error('Meetings failed:', (error as { code?: string }).code ?? (error as Error).name) } }
  const canEdit = edit.includes(body), own = `body=${body}`
  const ordered = mode === 'earlier' ? [...(rows ?? [])].reverse() : (rows ?? [])
  const months = [...new Set(ordered.map((m) => dayKey(m.startsAt, m.zone).slice(0, 7)))]
  return <Members title={TITLE} current="/meetings">
    <PageHeading title={`${BODY_WORDS[body]} meetings`} lead="When the meetings are, and the work to be done at each. Times are in the lodge’s own time." actions={canEdit ? <div className="acts"><LinkButton href={`/meetings/new?${own}`}>Add a meeting</LinkButton><LinkButton plain href={`/meetings/pattern?${own}`}>Make a season</LinkButton></div> : undefined} />
    <BodySwitch bodies={view} current={body} path="/meetings" extra={mode === 'month' ? `&view=month&m=${month}` : ''} />
    <nav aria-label="Way of looking"><div className="acts">
      <LinkButton plain={mode !== 'list'} href={`/meetings?${own}`}>Coming up</LinkButton>
      <LinkButton plain={mode !== 'month'} href={`/meetings?${own}&view=month&m=${month}`}>Month by month</LinkButton>
      <LinkButton plain={mode !== 'earlier'} href={`/meetings?${own}&view=earlier`}>Earlier</LinkButton>
    </div></nav>
    {broken && <Notice tone="warn" label="Not available now.">The calendar cannot be read at the moment. Try again in a minute.</Notice>}
    {rows === null && !broken && <Notice label="Not for you.">Your office may have changed. Ask the Secretary if you should be able to see this calendar.</Notice>}
    {rows !== null && mode === 'month' && <MonthTable month={month} meetings={rows} today={today} body={body} />}
    {rows !== null && mode !== 'month' && !rows.length && <Empty>{mode === 'earlier' ? 'No earlier meetings are on the calendar.' : canEdit ? 'Nothing is planned yet. Make the whole season at once from a pattern such as “the third Friday of September, November, January and March”, or add one meeting.' : 'Nothing is planned yet. The Secretary puts the meetings here.'}</Empty>}
    {mode !== 'month' && months.map((mo) => <Sheet key={mo} title={monthName(mo)} id={`m-${mo}`}><Rows>{ordered.filter((m) => dayKey(m.startsAt, m.zone).startsWith(mo)).map((m) => <Row key={m.id}
      name={<a href={`/meetings/${m.id}`}>{longDay(dayKey(m.startsAt, m.zone))}: {nameOf(m)}</a>}
      detail={<>{when(m)}{m.place && <>, {m.place}</>}<Warnings list={m.warnings} /></>}
      state={STATUS_WORDS[m.status]} tone={m.status === 'held' ? 'ok' : undefined} />)}</Rows></Sheet>)}
  </Members>
}

// A real table: weekdays are column headers, each day is a cell, the meetings of the day are links. Previous and next are links.
function MonthTable({ month, meetings, today, body }: { month: string; meetings: MeetingView[]; today: string; body: string }) {
  const at = (d: string) => meetings.filter((m) => dayKey(m.startsAt, m.zone) === d)
  const go = (m: string) => `/meetings?body=${body}&view=month&m=${m}`
  return <Sheet>
    <div className="acts"><a className="btn plain" href={go(shiftMonth(month, -1))}>Previous month<span className="sr">, {monthName(shiftMonth(month, -1))}</span></a><a className="btn plain" href={go(shiftMonth(month, 1))}>Next month<span className="sr">, {monthName(shiftMonth(month, 1))}</span></a></div>
    <DataTable id="cal" caption={monthName(month)} head={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']}>
      {weeksOf(month).map((week, i) => <tr key={i}>{week.map((d, j) => <td key={j} aria-current={d === today ? 'date' : undefined}>{d && <>
        <b>{Number(d.slice(8))}<span className="sr"> {WEEKDAYS[(j + 1) % 7]}</span></b>
        {at(d).map((m) => <span key={m.id} className="quiet"><a href={`/meetings/${m.id}`}>{clockIn(m.startsAt, m.zone)} {nameOf(m)}{m.status !== 'planned' && ` (${STATUS_WORDS[m.status]})`}</a>{m.warnings.length > 0 && <Warnings list={m.warnings} />}</span>)}
      </>}</td>)}</tr>)}
    </DataTable>
  </Sheet>
}
