import { currentPerson } from '../../modules/auth/session'
import { readableMailboxes } from '../../modules/mailbox/store'
import { BodyTabs } from '../_ui/BodyTabs'
import { bodyChoice } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Empty, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'

export const dynamic = 'force-dynamic'
const TITLE = 'Mail'

// The mailboxes this person may read in one body: their own office's, and those another office has shared with theirs. A person with none sees the same words as one in a body with no
// mailbox. Display only: every read checks mailbox.view again.
export default async function MailPage({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} /><SignedOut /></Members>
  const list = (await readableMailboxes().catch(() => [])).filter((m) => m.body === body)
  return <Members title={TITLE} current="/mail">
    <PageHeading title={TITLE} lead="The mailboxes you may read. You can read only; drafting and sending come later." />
    <BodyTabs bodies={bodies} body={body} path="/mail" label="Which mail" />
    <Sheet title="Mailboxes" id="mailboxes">
      {list.length === 0 ? <Empty>There is no mailbox for you to read.</Empty> : <Rows>{list.map((m) => <Row key={m.id} name={<a href={`/mail/${m.id}`}>{m.address}</a>} detail={m.office} state={m.paused ? 'Paused' : undefined} tone={m.paused ? 'warn' : undefined} />)}</Rows>}
    </Sheet>
  </Members>
}
