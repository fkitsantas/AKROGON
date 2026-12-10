import { currentPerson } from '../../../modules/auth/session'
import { getRequest } from '../../../modules/clearance/service'
import { longDay } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { bodyChoice, hrefIn } from '../../_ui/body'
import { Members } from '../../_ui/Members'
import { Confirm, Field, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { issueCertificateAction, recordDeliveryAction, stateStandingAction, withdrawRequestAction } from '../actions'
import { CAUSE_WORDS, CHANNEL_WORDS, DELIVERY_WORDS, STATUS_WORDS } from '../words'

export const dynamic = 'force-dynamic'

// One request. Display only: every action checks the permission again. The words about arrears are fixed: the certificate states it, and may not be withheld for it.
export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ body?: string }> }) {
  const { id } = await params
  const { body } = await bodyChoice(searchParams)
  const back = <a href={hrefIn('/clearance', body)}>All requests</a>
  if (!(await currentPerson().catch(() => null))) return <Members title="Request" current="/clearance"><PageHeading title="Request" back={back} /><SignedOut /></Members>
  const r = await getRequest(id).catch((error) => { if (error.message === 'FORBIDDEN' || error.code === 'NOT_FOUND' || error.message === 'NOT_FOUND') return null; throw error })
  if (!r) return <Members title="Request" current="/clearance"><PageHeading title="Request" back={back} /><SignedOut>This request does not exist, or you may not see it.</SignedOut></Members>
  const field = <input type="hidden" name="id" value={r.id} />
  const c = r.case
  const standing = !r.statement ? 'The Treasurer has not yet stated.' : `${r.statement.indebted ? 'Indebted' : 'Not indebted'}${c.kind === 'former' ? ' when he left' : ''}${r.statement.clearTo ? `, paid to ${longDay(r.statement.clearTo)}` : ''}${r.statement.dischargedOn ? `, discharged on ${longDay(r.statement.dischargedOn)}` : ''}. Stated by ${r.statement.statedBy}${r.statement.statedByOffice ? `, ${r.statement.statedByOffice}` : ''}, on ${longDay(r.statement.statedAt.slice(0, 10))}. This is the Treasurer’s statement, not a check against the accounts.`
  return <Members title={r.name} current="/clearance">
    <PageHeading title={r.name} back={back} lead={`${STATUS_WORDS[r.status] ?? r.status}. Asked on ${longDay(r.requestedOn)}, ${(CHANNEL_WORDS[r.channel] ?? r.channel).toLowerCase()}.`} />
    <Sheet title="The facts" id="facts">
      <p>{r.number ? `Membership number ${r.number}. ` : ''}{c.kind === 'member' ? 'A member.' : c.kind === 'former' ? `A former member: ${CAUSE_WORDS[c.cause]} on ${longDay(c.leftOn)}.` : 'No certificate can be made.'}</p>
      {c.kind !== 'none' && c.suspensions.length > 0 && <p>{c.suspensions.map((s) => `Suspended from ${longDay(s.from)}${s.to ? ` to ${longDay(s.to)}` : ' and still suspended'}.`).join(' ')} The certificate says so.</p>}
      <p><b>Standing.</b> {standing}</p>
      {r.statement?.indebted && <p className="quiet">Indebted. The certificate states it. It may not be withheld.</p>}
      <p className="quiet">The amount owed is never kept or printed: the certificate says only whether he is indebted.</p>
    </Sheet>
    {r.canState && <Sheet title={r.statement ? 'State it again' : 'Is he indebted?'} id="state">
      <ActionForm action={stateStandingAction} label="Record the statement" working="Saving…">
        {field}
        <Field label="Is he indebted to the body?" id="cl-ind"><select id="cl-ind" name="indebted" required defaultValue=""><option value="" disabled>Choose</option><option value="no">No, not indebted</option><option value="yes">Yes, indebted</option></select></Field>
        <Field label="Paid up to (optional)" id="cl-to"><input id="cl-to" name="clearTo" type="date" /></Field>
        <Field label="Debt discharged on (optional)" id="cl-dis" hint="Only if he was indebted and has since paid."><input id="cl-dis" name="dischargedOn" type="date" /></Field>
      </ActionForm>
    </Sheet>}
    {r.issued ? <Sheet title="The certificate" id="certificate">
      <p>Made on {longDay(r.issued.at.slice(0, 10))} by {r.issued.by}{r.issued.office ? `, ${r.issued.office}` : ''}. Nothing of it is kept in Files: the PDF is made again each time you download it, from what is recorded here. Hand it to the Brother himself, or send it by registered post in an envelope marked “Private and Confidential”.</p>
      <p><a className="btn" href={hrefIn(`/clearance/${r.id}/certificate`, body)}>Download the certificate</a></p>
      <p><a href={hrefIn(`/clearance/${r.id}/envelope`, body)}>Download the cover sheet marked “Private and Confidential”</a></p>
      <p className="quiet">The wording is a draft that has not yet been checked by someone with current knowledge of the Book of Constitutions.</p>
    </Sheet> : r.canIssue ? <Sheet title="The certificate" id="certificate">
      <p>Making the certificate records the facts and ends the request. The PDF is not kept anywhere: it is made again from the record each time it is downloaded. The wording is a draft that has not yet been checked by someone with current knowledge of the Book of Constitutions.</p>
      <Confirm summary="Make the certificate…">
        <p>This ends the request. The certificate will say what is shown above.</p>
        <ActionForm action={issueCertificateAction} label="Make the certificate" working="Making…">{field}</ActionForm>
      </Confirm>
    </Sheet> : r.canManage && <Sheet title="The certificate" id="certificate"><p className="quiet">{r.statement ? 'It cannot be made here: it may be this member’s own request (another officer makes it), or he has no certificate.' : 'It can be made once the Treasurer has stated whether he is indebted.'}</p></Sheet>}
    {r.issued && <Sheet title="Given to him" id="delivery">
      <p>{r.delivery ? `${DELIVERY_WORDS[r.delivery.how] ?? r.delivery.how} on ${longDay(r.delivery.on)}${r.delivery.reference ? `, reference ${r.delivery.reference}` : ''}. Recorded by ${r.delivery.by}${r.delivery.office ? `, ${r.delivery.office}` : ''}.` : 'Not yet recorded how it was given to him.'}</p>
      {r.canDeliver && <ActionForm action={recordDeliveryAction} label={r.delivery ? 'Correct the record' : 'Record it'} working="Saving…">
        {field}
        <Field label="How was it given?" id="cl-how"><select id="cl-how" name="how" required defaultValue={r.delivery?.how ?? ''}><option value="" disabled>Choose</option><option value="handed">Handed to him</option><option value="posted">Posted</option></select></Field>
        <Field label="On what day?" id="cl-on" hint="Leave empty for today."><input id="cl-on" name="on" type="date" defaultValue={r.delivery?.on ?? ''} /></Field>
        <Field label="Post office reference (optional)" id="cl-ref" hint="Only if it was posted."><input id="cl-ref" name="reference" maxLength={60} defaultValue={r.delivery?.reference ?? ''} /></Field>
      </ActionForm>}
    </Sheet>}
    {r.canManage && <Sheet title="Withdraw" id="withdraw">
      <Confirm summary="Withdraw this request…">
        <p>Use this if he no longer wants it, or the request was recorded by mistake. The request stays on the list as withdrawn.</p>
        <ActionForm action={withdrawRequestAction} label="Withdraw the request" tone="danger" working="Saving…">{field}</ActionForm>
      </Confirm>
    </Sheet>}
  </Members>
}
