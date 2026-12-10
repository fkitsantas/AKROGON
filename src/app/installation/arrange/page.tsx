import { currentPerson } from '../../../modules/auth/session'
import { planView } from '../../../modules/installation/arrange'
import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Stepper } from '../../_ui/Stepper'
import { DataTable, Field, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { SignInAgain, stale } from '../../handovers/SignInAgain'
import { hrefIn } from '../../_ui/body'
import { BodySwitch } from '../../meetings/parts'
import { confirmAction, keepAllAction } from '../actions'
import { chosen, myParts } from '../me'
import { meetingWhen, Progress, SeatRow } from '../parts'
import { STEPS, stepAt } from '../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Arrange the officers'

// One page for every office: the present holder, the person for next year, the state of each welcome email, and the list of every address before it is confirmed. Plain forms that work
// without script (each seat is a form of its own), with a progress bar and a toast added by script. Only the Elect arranges; others read.
/** The arrange-the-officers page (Server Component). `?body=` chooses the body. */
export default async function Arrange({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const person = await currentPerson().catch(() => null)
  const wrap = (children: React.ReactNode) => <Members title={TITLE} current="/installation"><PageHeading title={TITLE} back={<a href="/installation">The Installation</a>} />{children}</Members>
  if (!person) return wrap(<SignedOut />)
  const parts = await myParts(person.id)
  const body = parts && chosen((await searchParams).body, parts)
  if (!parts || !body) return wrap(<Notice label="Not for you.">Only the Master Elect (in a chapter, the First Principal Elect) arranges the officers; the officers who choose the Elect can read the list.</Notice>)
  let view: Awaited<ReturnType<typeof planView>>
  try { view = await planView(body) } catch (error) {
    if ((error as Error).message !== 'FORBIDDEN') console.error('Installation failed:', (error as { code?: string }).code ?? (error as Error).name)
    return wrap(<Notice label="Not for you.">Your office may have changed, or the Elect may be someone else now.</Notice>)
  }
  if (!view.plan && view.ended === 'done') return wrap(<Notice label="The Installation is done.">The officers have taken their places. See them on <a href={hrefIn('/offices', body)}>the offices page</a>; the next Installation starts when a new Elect is chosen on <a href="/installation">the Installation page</a>.</Notice>)
  if (!view.plan) return wrap(<Notice label="Nobody is chosen yet.">The Elect has to be chosen first, on <a href="/installation">the Installation page</a>.</Notice>)
  const zone = await lodgeZone()
  const here = `/installation/arrange?body=${body}`
  const confirmed = view.plan.state === 'confirmed'
  const elect = view.viewer === 'elect'
  const fresh = !stale(person)
  const who = body === 'lodge' ? 'Master Elect' : 'First Principal Elect'
  const edit = elect && fresh
  const seats = view.seats
  const body_ = seats.filter((s) => !s.chair) // every office of the plan; one with nobody in it and nothing chosen has nothing to decide, so it counts as decided (it can still be filled)
  const decided = body_.filter((s) => s.outcome || !s.holder).length
  const undecided = body_.filter((s) => s.undecided).length
  const people = view.seats.filter((s) => s.outcome === 'person' && s.email)
  const linked = view.meeting?.status === 'planned' ? view.meeting : null
  return <Members title={TITLE} current="/installation">
    <PageHeading title={TITLE} back={<a href={`/installation?body=${body}`}>The Installation</a>}
      lead={confirmed ? <>The list is confirmed. The officers take effect on {view.plan.effectiveAt ? dateTimeIn(view.plan.effectiveAt, zone) : 'the day of the Installation, when its meeting is back on the calendar'}. Until then you can still change anything, and a new person is welcomed at once.</>
        : 'Speak to each person first, then record the result here. Nobody has to accept in Akrogon: each new person is sent a welcome email when you confirm.'} />
    <BodySwitch bodies={parts.map((p) => p.body)} current={body} path="/installation/arrange" />
    <div className="sheet"><Stepper line names={STEPS} at={stepAt(view.plan.state)} label="Where the Installation stands" /></div>
    {!fresh && elect && <SignInAgain next={here} why="Changes to the officers need a sign-in from the last 15 minutes, and yours is older." />}
    {!elect && <Notice label="You can read this list.">Only the {who} arranges the officers. The head of the body or its Secretary sets the Elect on <a href="/installation">the Installation page</a>.</Notice>}

    <Sheet title="Officers for next year" id="officers">
      <Progress done={decided} of={body_.length} label="Offices decided" />
      {edit && undecided > 0 && <ActionForm action={keepAllAction} label="Keep everyone not yet decided" working="Keeping…" tone="plain"><input type="hidden" name="plan" value={view.plan.id} /></ActionForm>}
      <ol className="seats">{seats.map((s) => s.chair
        ? <li key={`${s.officeId}-${s.seat}`} className="seat"><div className="seat-head"><span><b>{s.office}</b><span className="quiet">Now: {s.holder ?? 'nobody'}. Chosen on the Installation page.</span></span><a href={`/installation?body=${body}`}>Open<span className="sr"> the Installation page</span></a></div></li>
        : <SeatRow key={`${s.officeId}-${s.seat}`} planId={view.plan!.id} seat={s} edit={edit} confirmed={confirmed} />)}</ol>
          </Sheet>

    <Sheet title={confirmed ? 'The confirmed list' : 'Check every address, then confirm'} id="confirm">
      {people.length === 0 ? <p className="quiet">No new person is on the list. Those who stay or whose office is left empty need no email.</p>
        : <DataTable id="addresses" caption="Every address that will be welcomed" head={['Office', 'Email address', 'Akrogon']}>
          {people.map((s) => <tr key={`${s.officeId}-${s.seat}`}><td>{s.office}{s.seat > 1 ? `, seat ${s.seat}` : ''}</td><td><b>{s.email}</b></td><td>{s.known ? 'Known to Akrogon' : <span className="state warn">Not known yet</span>}</td></tr>)}
        </DataTable>}
      {!confirmed && edit && <>
        <p>A wrong address would give the office to somebody else. When you confirm, each new person is sent a welcome email, and the people who leave an office are told in Akrogon. Nothing takes effect before the meeting ends.</p>
        <ActionForm action={confirmAction} label="Confirm the list" working="Confirming…">
          <input type="hidden" name="plan" value={view.plan.id} />
          <Field label="The Installation meeting" hint="The officers take effect when it is due to end."><select name="meeting" required defaultValue={linked?.id ?? view.meetings[0]?.id ?? ''}>
            <option value="" disabled>Choose a meeting</option>
            {view.meetings.map((m) => <option key={m.id} value={m.id}>{m.title ?? 'Installation'}: {meetingWhen(m)}</option>)}
          </select></Field>
        </ActionForm>
        {view.meetings.length === 0 && <p className="empty">No Installation meeting is on the calendar. Ask the Secretary to add one, of the kind “Installation”, then reload this page.</p>}
      </>}
      {confirmed && <p className="quiet">If an email could not be sent, it says so beside the name above, and you can send it again. It does not stop the Installation.</p>}
    </Sheet>
  </Members>
}
