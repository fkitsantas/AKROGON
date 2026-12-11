import { currentPerson } from '../../../modules/auth/session'
import { listLodgeYear } from '../../../modules/lodgeyear/service'
import { ActionForm } from '../../_ui/ActionForm'
import { Confirm, Empty, Field, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { calendarsOf, chosenBody } from '../meetings/me'
import { BodySwitch } from '../meetings/parts'
import { clearDateAction, setDateAction } from './actions'
import { HELP, MONTH_NAMES } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Lodge year'

// The yearly dates of one body (election, installation, year end, accounts) and the next time each falls. The service checks the right to see meetings; this page only shows what it gives.
export default async function LodgeYear({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const person = await currentPerson().catch(() => null)
  if (!person) return <><PageHeading title={TITLE} /><SignedOut /></>
  const { view, edit } = await calendarsOf()
  const body = chosenBody((await searchParams).body, view)
  if (!body) return <><PageHeading title={TITLE} /><Notice label="Not for you.">The dates of the year are shown to the offices that plan meetings. Ask the Secretary if you should be able to see them.</Notice></>
  let page: Awaited<ReturnType<typeof listLodgeYear>> | null = null
  try { page = await listLodgeYear(body) } catch (error) { if ((error as Error).message !== 'FORBIDDEN') console.error('Lodge year failed:', (error as { code?: string }).code ?? (error as Error).name) }
  const canEdit = edit.includes(body)
  return <>
    <PageHeading title={`${body === 'chapter' ? 'Chapter' : 'Lodge'} year`} lead="The dates your by-laws fix each year. The offices that need to act are given a task and told in good time before each one. Rule numbers are for reference and have not yet been checked." />
    <BodySwitch bodies={view} current={body} path="/lodge-year" />
    {!page && <Notice tone="warn" label="Not available now.">The dates cannot be read at the moment. Try again in a minute, or ask the Secretary if your office has changed.</Notice>}
    {page && page.dates.every((d) => d.month === null) && <Empty>{canEdit ? 'No date is set yet. Set each one below, as the day and month your by-laws give.' : 'No date is set yet. The Secretary can set them.'}</Empty>}
    {page && page.dates.map((d) => <Sheet key={d.kind} title={d.label} id={d.kind}>
      <p className="quiet">{HELP[d.kind]} {d.rule}.</p>
      <p>{d.nextOn ? <>Next: <b>{d.nextText}</b>.{d.meetingId && <> It is held at <a href={`/meetings/${d.meetingId}`}>a meeting on the calendar</a>.</>}</> : 'Not set.'}</p>
      {d.kind === 'year_end' && page.returnDue && <p>The annual return is then due on <b>{page.returnDue.nextText}</b> ({d.returnMonths === 1 ? 'one month' : `${d.returnMonths} months`} later). {page.returnDue.rule}; the number of months has not yet been checked.</p>}
      {canEdit && <ActionForm action={setDateAction} label={d.month === null ? 'Set the date' : 'Save the date'} working="Saving…">
        <div className="form">
          <input type="hidden" name="body" value={body} /><input type="hidden" name="kind" value={d.kind} />
          <Field label="Month"><select name="month" required defaultValue={d.month ?? ''}>{d.month === null && <option value="">Choose…</option>}{MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
          <Field label="Day of the month" hint="1 to 31. A day the month does not have falls on its last day."><input name="day" type="number" inputMode="numeric" min={1} max={31} required defaultValue={d.day ?? ''} /></Field>
          <Field label="Days of warning" hint="How long before the date the offices are given a task. 0 to 120."><input name="leadDays" type="number" inputMode="numeric" min={0} max={120} required defaultValue={d.leadDays} /></Field>
          {d.kind === 'year_end' && <Field label="Months until the annual return is due" hint="Usually 1 in London and the Provinces, and 3 elsewhere. Please check with the Grand Secretary’s office."><input name="returnMonths" type="number" inputMode="numeric" min={1} max={6} required defaultValue={d.returnMonths} /></Field>}
        </div>
      </ActionForm>}
      {canEdit && d.month !== null && <Confirm summary="Remove this date…">
        <p>Nobody will be reminded of it again, and the next year&rsquo;s reminder is not made. A task already given stays where it is. You can set the date again at any time.</p>
        <ActionForm action={clearDateAction} label="Remove the date" tone="danger" working="Removing…"><input type="hidden" name="body" value={body} /><input type="hidden" name="kind" value={d.kind} /></ActionForm>
      </Confirm>}
    </Sheet>)}
  </>
}
