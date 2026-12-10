import { currentPerson } from '../../modules/auth/session'
import { listRequests, requestChoices } from '../../modules/clearance/service'
import { personMay } from '../../modules/offices/guard'
import { longDay } from '../../platform/zone'
import { ActionForm } from '../_ui/ActionForm'
import { BodyTabs } from '../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Empty, Field, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { openRequestAction } from './actions'
import { CAUSE_WORDS, CHANNEL_WORDS, STATUS_WORDS } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Clearance certificates'

// The requests for a clearance certificate in one body. The service decides who may read them (the Secretary who records them, the Treasurer who states the standing); this page only shows what it gives.
export default async function ClearancePage({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/clearance"><PageHeading title={TITLE} /><SignedOut /></Members>
  const list = await listRequests(body).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!list) return <Members title={TITLE} current="/clearance"><PageHeading title={TITLE} /><SignedOut>Only the officers who record clearance requests, and the Treasurer, can open this.</SignedOut></Members>
  const mayOpen = await personMay('clearance.manage', body) // display only: openRequest() checks again
  const choices = mayOpen ? await requestChoices(body).catch(() => []) : []
  return <Members title={TITLE} current="/clearance">
    <PageHeading title={TITLE} lead={`A member of the ${body} may ask for a certificate whenever he wishes. It is free, and it is never refused because he is in arrears: the certificate says so.`} />
    <BodyTabs bodies={bodies} body={body} path="/clearance" label="Which body" />
    {mayOpen && <Sheet title="A new request" id="new-request">
      {choices.length === 0 ? <Empty>Every member who could ask already has a request open.</Empty> :
        <ActionForm action={openRequestAction} label="Record the request" working="Saving…" base="/clearance" suffix={body === 'lodge' ? '' : `?body=${body}`}>
          <input type="hidden" name="body" value={body} />
          <Field label="Member" id="cl-person"><select id="cl-person" name="personId" required defaultValue=""><option value="" disabled>Choose a member</option>{choices.map((x) => <option key={x.id} value={x.id}>{x.name}{x.number ? `, number ${x.number}` : ''}</option>)}</select></Field>
          <Field label="How he asked" id="cl-channel"><select id="cl-channel" name="channel" defaultValue="letter">{Object.entries(CHANNEL_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="The day he asked (optional)" id="cl-day" hint="Today if you leave it empty."><input id="cl-day" name="requestedOn" type="date" /></Field>
        </ActionForm>}
    </Sheet>}
    <Sheet title="Requests" id="requests">
      {list.length === 0 ? <Empty>There are no requests.</Empty> : <Rows>{list.map((r) => <Row key={r.id}
        name={<a href={hrefIn(`/clearance/${r.id}`, body)}>{r.name}</a>}
        detail={`Asked on ${longDay(r.requestedOn)}, ${(CHANNEL_WORDS[r.channel] ?? r.channel).toLowerCase()}. ${r.case.kind === 'former' ? `Left: ${CAUSE_WORDS[r.case.cause]}. ` : ''}${r.status === 'open' ? (r.statement ? 'The Treasurer has stated.' : 'Waiting for the Treasurer.') : ''}`}
        state={STATUS_WORDS[r.status] ?? r.status} tone={r.status === 'open' && !r.statement ? 'warn' : undefined} />)}</Rows>}
    </Sheet>
  </Members>
}
