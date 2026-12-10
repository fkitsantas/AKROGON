import { currentPerson } from '../../modules/auth/session'
import { planView } from '../../modules/installation/arrange'
import { electView } from '../../modules/installation/service'
import { Members } from '../_ui/Members'
import { Stepper } from '../_ui/Stepper'
import { Confirm, Empty, LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { SignInAgain, stale } from '../handovers/SignInAgain'
import { BodySwitch } from '../meetings/parts'
import { BODY_WORDS } from '../meetings/words'
import { chosen, myParts } from './me'
import { CancelPlan, CompleteNow, ElectForm, LinkMeeting, meetingWhen } from './parts'
import { STEPS, stepAt } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Installation'

// The Installation of next year's officers: who is chosen Master Elect (or Principals Elect), the meeting at which it takes effect, and the way on to arranging the officers. For the
// holders of installation.elect and for the Elect. Display only: every service checks the right again, and the page offers no button that the service would refuse for this person.
/** The Installation page (Server Component). `?body=` chooses the body. */
export default async function InstallationPage({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const person = await currentPerson().catch(() => null)
  const wrap = (children: React.ReactNode) => <Members title={TITLE} current="/installation"><PageHeading title={TITLE} />{children}</Members>
  if (!person) return wrap(<SignedOut />)
  const parts = await myParts(person.id)
  if (parts === null) return wrap(<Notice tone="warn" label="Not available now.">The Installation cannot be read at the moment. Try again in a minute.</Notice>)
  const body = chosen((await searchParams).body, parts)
  if (!body) return wrap(<Notice label="Not for you.">This page is for the Worshipful Master and the Secretary (in a chapter, the First Principal and the Scribe E.), who choose the Elect, and for the Elect, who arranges the officers. Ask the Secretary if you should be able to see it.</Notice>)
  let view: Awaited<ReturnType<typeof planView>>
  try { view = await planView(body) } catch (error) {
    if ((error as Error).message !== 'FORBIDDEN') console.error('Installation failed:', (error as { code?: string }).code ?? (error as Error).name)
    return wrap(<Notice label="Not for you.">Your office may have changed. Ask the Secretary if you should be able to see this page.</Notice>)
  }
  const lodge = body === 'lodge'
  const elect = view.canElect ? await electView(body).catch(() => null) : null
  const here = `/installation?body=${body}`
  const fresh = !stale(person)
  const state = view.plan?.state ?? null
  const asElect = view.viewer === 'elect'
  const open = state === 'elect' || state === 'confirmed'
  const title = lodge ? 'Master Elect' : 'The three Principals Elect'
  const head = lodge ? 'Master Elect' : 'First Principal Elect'
  const allowEdit = fresh && view.canElect && !!elect
  return <Members title={TITLE} current="/installation">
    <PageHeading title={`${BODY_WORDS[body]} Installation`} lead="Next year’s officers take office when the Installation meeting ends. This page records who was elected; it does not replace the election. The Master Elect then arranges the officers." />
    <BodySwitch bodies={parts.map((p) => p.body)} current={body} path="/installation" />
    <div className="sheet"><Stepper line names={STEPS} at={stepAt(state)} label="Where the Installation stands" /></div>
    {!fresh && <SignInAgain next={here} why="Changes to the Installation need a sign-in from the last 15 minutes, and yours is older." />}
    {asElect && open && <Notice tone="info" label={`You are ${lodge ? 'the Master Elect' : 'the First Principal Elect'}.`} action={<LinkButton href={`/installation/arrange?body=${body}`}>{state === 'confirmed' ? 'See the officers' : 'Arrange the officers'}</LinkButton>}>
      You arrange each officer after speaking to them. Nothing changes before the Installation, and until then you can change anything.</Notice>}
    {view.meeting?.status === 'cancelled' && <Notice tone="warn" label="The Installation meeting was cancelled.">Nothing changes until an Installation meeting is on the calendar again. {asElect && view.meetings.length > 0 ? 'Link another one below.' : 'Ask the Secretary to put it back on the calendar.'}</Notice>}

    <Sheet title={title} id="elect">
      {elect && allowEdit && !elect.chairs.length && <Empty>The head of this body has no role set, so Akrogon cannot tell which office the Elect takes. Ask the Administrator to set it on the office page.</Empty>}
      {elect && allowEdit ? elect.chairs.map((c) => <div key={c.officeId} className="chair">
        <h3>{c.office}</h3>
        <p className="quiet">Now: {c.holder ?? 'nobody holds this office'}. {c.elect ? <>Chosen: <b>{c.elect.email}</b> ({c.elect.choice === 'continues' ? 'stays another year' : c.elect.choice === 'suggested' ? 'as suggested' : 'another person'}).</> : 'Nobody is chosen yet.'}</p>
        <details className="how" open={!c.elect}><summary>{c.elect ? 'Change who is chosen' : 'Choose the next ' + c.office}</summary>
          <ElectForm body={body} chair={c} empty={elect.headSeatEmpty} lodge={lodge} />
        </details>
      </div>)
      : view.chairs.length > 0 ? <Rows>{view.chairs.map((c) => <Row key={c.office} name={`${c.office}: ${c.email}`} detail={c.choice === 'continues' ? 'Stays for another year.' : undefined} />)}</Rows>
        : <Empty>{elect === null && view.canElect ? 'The choices cannot be read at the moment. Try again in a minute.' : 'Nobody is chosen yet.'}</Empty>}
      {lodge && <p className="quiet">The Book of Constitutions asks that the Master has served a year as Master or Warden, or has a dispensation (Rules 105 and 109), and that nobody serves more than two years in a row without one (Rule 115). Akrogon warns about these and never blocks, because it may not hold the earlier history.</p>}
    </Sheet>

    {view.plan && <Sheet title="The Installation meeting" id="meeting">
      {view.meeting
        ? <p><b>{view.meeting.title ?? 'Installation'}</b>: {meetingWhen(view.meeting)}. {view.meeting.status === 'planned' ? 'The officers take effect when it is due to end.' : view.meeting.status === 'held' ? 'It was held.' : 'It was cancelled.'}</p>
        : <p>No meeting is linked yet. You choose one when you confirm the list of officers.</p>}
      <p className="quiet">The officers change within about 15 minutes after the meeting ends. The outgoing officers keep their access until then. If the Secretary marks the meeting as held, it takes effect at once.</p>
      {fresh && asElect && open && view.meetings.length > 0 && <LinkMeeting planId={view.plan.id} meetings={view.meetings} linked={view.meeting?.status === 'planned' ? view.meeting.id : null} label={view.meeting ? 'Link another meeting' : 'Link the meeting'} />}
      {open && view.meetings.length === 0 && !view.meeting && <Empty>No Installation meeting is on the calendar. Ask the Secretary to add one: a meeting of the kind “Installation”.</Empty>}
      {fresh && asElect && state === 'confirmed' && view.plan.dateCame && <><p>The time has come but the officers have not changed yet.</p><Confirm summary="Make it take effect now…"><p>The new officers take office at once and the outgoing officers lose their access. This cannot be undone.</p><CompleteNow planId={view.plan.id} /></Confirm></>}
    </Sheet>}

    {view.plan && open && fresh && view.canElect && <Sheet title="Call it off" id="cancel">
      <Confirm summary="Cancel the Installation…">
        <p>Nothing changes: the present officers stay. Everything arranged is cancelled, and the people who were told are told it is off. Use this if the Elect cannot be installed; then choose again.</p>
        <CancelPlan planId={view.plan.id} />
      </Confirm>
    </Sheet>}
    {view.plan && state === 'elect' && <p className="quiet">When the officers are arranged and confirmed, each person is sent a welcome email: the office, the lodge, the day they take over and how to sign in. It gives no access by itself. The {head} confirms.</p>}
  </Members>
}
