// One handover: where it stands, what this person must do, approvals, invitation, checklist and the buttons to finish or stop it.
// Who may see it: whoever transferView allows (managers, the outgoing holder, approvers). The buttons follow what this person holds and are display only: each action's service checks again.
// Acts that need a fresh sign-in show the sign-in sheet instead of the button.

import { currentPerson } from '../../../modules/auth/session'
import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'
import { draftPlan } from '../../../modules/transfers/choices'
import { transferView } from '../../../modules/transfers/service'
import { Dialog } from '../../_ui/Dialog'
import { Members } from '../../_ui/Members'
import { Stepper } from '../../_ui/Stepper'
import { BodyTag, Confirm, Field, Notice, PageHeading, Row, Rows, Sheet, SignedOut, bodyOf } from '../../_ui/parts'
import { ActionForm } from '../../_ui/ActionForm'
import { approveAction, cancelAction, completeAction, continueAction, refuseAction, replaceAction, resendAction, riskAction, sendAction, tickAction } from '../actions'
import { whoAmI } from '../me'
import { SignInAgain, stale } from '../SignInAgain'
import { STEPS, day, dayTime, deciding, isClosed, mayDecide, mayReplace, nextRun, outcome, stepOf, waits, whoApproves, type View } from '../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Handover'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const MAIL: Record<string, string> = {
  queued: 'The invitation goes out with the next scheduled run, about {time}.', running: 'The invitation is being sent now.',
  done: 'The invitation was handed to the mail server. That does not prove it was read.',
  uncertain: 'Akrogon cannot tell whether the invitation was sent. Send it again: the old link stops working when you do.',
  failed: 'Akrogon cannot tell whether the invitation was sent. Send it again: the old link stops working when you do.',
}

/** The handover page (Server Component). `?dialog=` opens a dialog without script. */
export default async function HandoverPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ dialog?: string }> }) {
  const { id } = await params
  const { dialog } = await searchParams
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/handovers"><PageHeading title={TITLE} /><SignedOut /></Members>
  const gone = (label: string, text: string) => <Members title={TITLE} current="/handovers"><PageHeading title={TITLE} /><Notice label={label}>{text} <a href="/handovers">Back to the handovers</a></Notice></Members>
  if (!UUID.test(id)) return gone('Not found.', 'There is no such handover.')
  let v: View
  try { v = await transferView(id) } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'NOT_FOUND') return gone('Not found.', 'There is no such handover.')
    if ((error as Error).message === 'FORBIDDEN') return gone('Not for you.', 'Handovers are shown to people who manage them, to the holder of the office being handed over, and to the people who must approve.')
    console.error('Handovers failed:', code ?? (error as Error).name)
    return gone('Not available now.', 'This handover cannot be read at the moment. Try again in a minute.')
  }
  const zone = await lodgeZone()
  const me = await whoAmI(person)
  const closed = isClosed(v.status)
  const now = waits(v, me)
  const plan = v.status === 'draft' && me.manage ? await draftPlan(id).catch(() => null) : null
  const rowsMine = v.approvals.some((a) => mayDecide(v, me, a) || mayReplace(v, me, a))
  const needsFresh = !closed && (me.manage || rowsMine) && stale(person)
  const step = stepOf(v.status)
  const seat = v.seat > 1 ? ` (seat ${v.seat})` : ''
  const hidden = <><input type="hidden" name="id" value={v.id} /><input type="hidden" name="title" value={v.office.name} /></>
  const here = `/handovers/${v.id}`
  // A handover that ended without being completed has nothing left to tick. A completed one keeps its checklist only while a required item is still open: that is work, not a result.
  const live = !closed || (v.status === 'completed' && v.openRequired > 0)
  const canTick = live && (me.manage || (!closed && v.outgoingEmail === me.email) || (v.status === 'completed' && v.incomingEmail === me.email))
  const open = (name: string) => dialog === name
  const deciders = v.approvals.map((a, i) => ({ a, i })).filter(({ a }) => mayDecide(v, me, a))
  const others = v.approvals.filter((a) => !a.decision && !mayDecide(v, me, a)).map((a) => whoApproves(v, a))

  return <Members title={`${TITLE}: ${v.office.name}`} current="/handovers"><div className="in-body" data-body={bodyOf(v.office.scope)}>
    <BodyTag scope={v.office.scope} />
    <PageHeading title={`Handover of ${v.office.name}${seat}`} back={<a href="/handovers">All handovers</a>} />
    <p className="fromto"><span><small>From</small><b title={v.outgoingEmail ?? undefined}>{v.outgoingEmail ?? 'Nobody (the seat is vacant)'}</b></span><span className="arrow" aria-hidden="true">&rarr;</span><span><small>To</small><b title={v.incomingEmail}>{v.incomingEmail}</b></span></p>
    {closed
      ? <Notice tone={v.status === 'completed' ? 'ok' : 'info'} label={v.status === 'completed' ? 'Complete.' : 'Ended.'}>{outcome(v)}</Notice>
      : deciders.length > 0 && !needsFresh
        ? <div className="notice move"><p><b>Your move.</b> Your approval is needed.{others.length > 0 && <> {others.join(' and ')} must approve too.</>}</p>
          <div className="acts">{deciders.map(({ a, i }) => <div key={i} className="acts">

    <ActionForm action={approveAction} label={`Approve the handover of ${v.office.name}`} working="Approving…"><input type="hidden" name="id" value={v.id} /><input type="hidden" name="office" value={a.requiredOfficeId} /></ActionForm>
    <Dialog id={`refuse-${i}`} title="Refuse this handover" opener="Refuse…" open={open(`refuse-${i}`)} href={`${here}?dialog=refuse-${i}`}>
      <p>Refusing ends the handover. {v.outgoingEmail ?? 'The present holder'} keeps the office and nobody is given access. The others will read your reason.</p>
      <ActionForm action={refuseAction} label="Refuse the handover" working="Refusing…" tone="danger" closes>
        <input type="hidden" name="id" value={v.id} /><input type="hidden" name="office" value={a.requiredOfficeId} />
        <Field label="Why do you refuse?" hint="A few words, at most 200 characters."><textarea className="ha-area" name="reason" rows={3} maxLength={200} required data-first /></Field>
      </ActionForm>
    </Dialog>
          </div>)}</div></div>
        : <Notice tone={now.mine ? 'warn' : 'info'} label={now.mine ? 'Your move.' : 'Waiting.'}>{now.line}{!now.mine && now.who && now.line && <> Next: {now.who}.</>}</Notice>}
    {step !== null && <div className="sheet"><Stepper line names={STEPS} at={step === 'all' ? undefined : step} all={step === 'all'} label="Where the handover stands" /></div>}

    {v.route === 'installation' && !closed && <Sheet title="Part of the Installation" id="installation"><p>This handover is arranged by the Master Elect together with the other officers of the Installation, and takes effect with them. It is changed, or cancelled, on the Installation pages, not here.</p><p><a href="/installation">Open the Installation</a></p></Sheet>}
    {v.held && me.manage && <Sheet title="Paused" id="held">
      <p>The website was restored from a backup, so what was approved after the backup is lost. Nothing moves until you continue. The people who still have to approve are asked again.</p>
      <ActionForm action={continueAction} label="Continue the handover" working="Continuing…">{hidden}</ActionForm>
    </Sheet>}
    {needsFresh && <SignInAgain next={here} />}


    <div className="cols">
      <div>
    {v.status === 'draft' && <Sheet title="Before it is sent" id="draft">
      {plan ? <>
        <p>{plan.approvers.length === 1 ? 'This person is asked' : 'These people are asked'} to approve first: {plan.approvers.join('; ')}. Nobody is emailed before that.{plan.adminMayJoin && ' You may not hold every permission this seat gives, so an Administrator is asked too.'}</p>
        {!plan.smtp && <Notice tone="warn" label="Email is not set up.">The invitation cannot be sent until the Administrator sets up email in Settings.</Notice>}
      </> : <p>Sending asks the people who must approve. Nobody is emailed before that.</p>}
      {me.manage && !needsFresh && <ActionForm action={sendAction} label="Send for approval" working="Sending…">{hidden}</ActionForm>}
    </Sheet>}

    {v.approvals.length > 0 && <Sheet title="Approvals" id="approvals">
      <Rows>{v.approvals.map((a, i) => {
        const replace = mayReplace(v, me, a)
        return <Row key={`${a.requiredOfficeId}-${i}`} name={whoApproves(v, a)}
          detail={a.decision ? <>{a.replaced ? 'Given for the holder by an Administrator' : a.decision === 'approved' ? 'Approved' : 'Refused'}{a.decidedBy && <> by {a.decidedBy}</>}{a.decidedAt && <> on {day(a.decidedAt, v.zone)}</>}.{a.reason && <> Reason: {a.reason}</>}</> : a.nobodyToDecide ? 'Nobody holds this office now, so nobody can give this approval. An Administrator can stand in, or the handover can be cancelled.' : undefined}
          state={a.decision ? (a.decision === 'approved' ? 'Approved' : 'Refused') : closed ? 'Not given' : a.nobodyToDecide ? 'Nobody to decide' : 'Waiting'} tone={a.decision === 'approved' ? 'ok' : a.decision ? 'late' : 'warn'}>
          {replace && !needsFresh && <Dialog id="replace" title="Give the holder's approval" opener="Give the holder's approval…" open={open('replace')} href={`${here}?dialog=replace`}>
            <p>Use this only if {v.outgoingEmail ?? 'the holder'} cannot act. It is recorded with your name and your reason, and the holder is told at once. You cannot also give another approval of this handover.</p>
            <ActionForm action={replaceAction} label="Give the holder's approval" working="Recording…" closes>
              <input type="hidden" name="id" value={v.id} />
              <Field label="Why can the holder not act?" hint="A few words, at most 200 characters."><textarea className="ha-area" name="reason" rows={3} maxLength={200} required data-first /></Field>
            </ActionForm>
          </Dialog>}
        </Row>
      })}</Rows>
      {deciding(v) && deciders.length === 0 && (me.email === v.createdBy || me.email === v.incomingEmail) && <p className="quiet">{me.email === v.incomingEmail ? 'This handover is for you, so you cannot approve it.' : 'You started this handover, so you cannot approve it while somebody else can.'}</p>}
    </Sheet>}

    {v.invitation.sequence > 0 && !closed && <Sheet title="The invitation" id="invitation">
      {me.manage ? <>
        <p>{v.invitation.mail ? (MAIL[v.invitation.mail] ?? '').replace('{time}', nextRun(v.zone)) : 'The invitation has not been queued yet.'}</p>
        <p>{v.displayStatus === 'expired' ? 'The link has expired.' : v.invitation.live ? 'The link works until it is used, replaced or expires.' : 'No link can be used at the moment.'} Sent {v.invitation.sequence} {v.invitation.sequence === 1 ? 'time' : 'times'}; {v.invitation.sendsLeft} more {v.invitation.sendsLeft === 1 ? 'send is' : 'sends are'} possible.</p>
      </> : <p>{v.invitation.invitedAt ? `The new holder was invited on ${dateTimeIn(v.invitation.invitedAt, zone)}.` : 'The new holder has been invited.'} {v.displayStatus === 'expired' ? 'The link has expired.' : ''}</p>}
      {me.manage && !needsFresh && ['invited', 'expired'].includes(v.status) && !v.held && (v.invitation.sendsLeft === 0
        ? <p><b>The limit of sends has been reached.</b> Cancel this handover and start a new one.</p>
        : <>
          {v.invitation.resendInSeconds > 0 && <p className="quiet">It was sent a moment ago. You can send it again in {v.invitation.resendInSeconds} seconds: reload this page then.</p>}
          <ActionForm action={resendAction} label="Send the invitation again" working="Sending…" tone="plain">{hidden}</ActionForm>
        </>)}
    </Sheet>}

    {!closed && me.manage && v.route !== 'installation' && <Sheet title="Finish or stop" id="finish">
      {v.status === 'accepted' && (v.waiting === null
        ? <><p>It is ready. {v.effectiveAt && Date.parse(v.effectiveAt) > Date.now() ? `It would complete by itself on ${day(v.effectiveAt, v.zone)}. Completing now ignores that date.` : 'It completes by itself within a few minutes.'}</p>
          {!needsFresh && <Dialog id="complete" title="Complete the handover now" opener="Complete now…" open={open('complete')} href={`${here}?dialog=complete`}>
            <p><b>{v.outgoingEmail ? `${v.outgoingEmail} loses access to ${v.office.name} at once` : `${v.office.name} is vacant now, so nobody loses access`}, and {v.incomingEmail} gains it.</b> The office keeps its records, tasks and history.{v.openRequired > 0 && ` ${v.openRequired} required checklist ${v.openRequired === 1 ? 'item is' : 'items are'} not finished: the checklist never holds this back.`} This cannot be undone here.</p>
            <ActionForm action={completeAction} label="Complete the handover now" working="Completing…" tone="danger" closes>{hidden}</ActionForm>
          </Dialog>}</>
        : <p>It cannot be completed yet. {v.waiting}</p>)}
      {!needsFresh && <Confirm summary="Cancel this handover…">
        <p>The office stays as it was and {v.outgoingEmail ?? 'nobody'} keeps it. The invitation link stops working and the people involved are told. The checklist and the history stay.</p>
        <ActionForm action={cancelAction} label="Cancel this handover" working="Cancelling…" tone="danger">{hidden}</ActionForm>
      </Confirm>}
    </Sheet>}

    {v.items.length > 0 && <Sheet title="Handover checklist" id="checklist">
      <p>{v.handoverFinished ? 'Finished: every required item is done, or its risk was accepted by name.' : `${v.openRequired} required ${v.openRequired === 1 ? 'item is' : 'items are'} still open.`} The checklist never delays the change of access.</p>
      <ul className="rows">{v.items.map((i) => <li key={i.id}>
        <span><b>{i.title}</b>
          <span className="quiet">{i.required ? 'Required' : 'Optional'}{i.done && i.doneBy ? `. Done by ${i.doneBy}${i.doneAt ? ` on ${day(i.doneAt, v.zone)}` : ''}` : ''}{i.riskAcceptedBy ? `. Risk accepted by ${i.riskAcceptedBy}` : ''}.</span>
          {i.note && <span className="quiet notes">Note: {i.note}</span>}
        </span>
        <span className={i.done ? 'state ok' : i.riskAcceptedBy ? 'state warn' : 'state'}>{i.done ? 'Done' : i.riskAcceptedBy ? 'Risk accepted' : 'Open'}</span>
        {canTick && <ActionForm action={tickAction} label={i.done ? `Reopen: ${i.title}` : `Mark done: ${i.title}`} tone="plain" working="Saving…"
          undo={i.done ? undefined : { label: `Undo: ${i.title}`, action: tickAction, fields: { item: i.id, done: 'false', title: i.title } }}>
          <input type="hidden" name="item" value={i.id} /><input type="hidden" name="title" value={i.title} /><input type="hidden" name="done" value={i.done ? 'false' : 'true'} />
          {!i.done && <details><summary>Add a note</summary><Field label="Note (optional)" hint="At most 500 characters."><textarea className="ha-area" name="note" rows={2} maxLength={500} /></Field></details>}
        </ActionForm>}
        {me.manage && !needsFresh && i.required && !i.done && !i.riskAcceptedBy && <Confirm summary={`Accept the risk: ${i.title}`}>
          <p>You will be recorded by name, {me.email}, as accepting that this is not done. The checklist then counts as finished.</p>
          <ActionForm action={riskAction} label="Accept the risk in my name" working="Saving…" tone="danger">
            <input type="hidden" name="item" value={i.id} /><input type="hidden" name="title" value={i.title} />
            <Field label="Why is it left undone?" hint="A note is needed. At most 500 characters."><textarea className="ha-area" name="note" rows={2} maxLength={500} required /></Field>
          </ActionForm>
        </Confirm>}
      </li>)}</ul>
    </Sheet>}
      </div>
      <aside>
    <Sheet title="The handover" id="facts"><dl>
      <div><dt>Office</dt><dd>{v.office.name}{seat}</dd></div>
      {v.acceptedAt && <div><dt>Accepted</dt><dd>{day(v.acceptedAt, v.zone)}</dd></div>}
      <div><dt>When</dt><dd>{v.effectiveAt ? `On ${day(v.effectiveAt, v.zone)}` : v.route === 'installation' ? 'When the Installation meeting is on the calendar again' : 'As soon as it is approved and accepted'}</dd></div>
      <div><dt>Started</dt><dd>{dayTime(v.createdAt, v.zone)}{v.createdBy && <> by {v.createdBy}</>}</dd></div>
    </dl></Sheet>
      </aside>
    </div>
  </div></Members>
}
