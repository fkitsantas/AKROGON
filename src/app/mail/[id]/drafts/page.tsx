import { currentPerson } from '../../../../modules/auth/session'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { listDrafts } from '../../../../modules/mailbox/drafts'
import { readThread } from '../../../../modules/mailbox/store'
import { dateTimeIn } from '../../../../platform/zone'
import { ActionForm } from '../../../_ui/ActionForm'
import { Members } from '../../../_ui/Members'
import { Empty, Field, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../../../_ui/parts'
import { createDraftAction } from '../../draft-actions'
import { NOT_HERE, STATE_WORDS } from '../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Mail'
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

// The drafts of a mailbox for a person who may write them (level 2) and a form for a new one; `?thread=` starts a reply to that conversation, with the subject and the last
// sender filled in (the person may change both). A person who only reads is told the page is not for them, in the same words as for no mailbox. Display only: every change checks again.
export default async function Drafts({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ thread?: string }> }) {
  const { id } = await params
  const thread = first((await searchParams).thread)
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} /><SignedOut /></Members>
  const [list, zone] = await Promise.all([listDrafts(id).catch(() => null), lodgeZone()])
  if (!list) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} back={<a href="/mail">Back to the mailboxes</a>} /><Notice tone="warn" label="Not available.">{NOT_HERE}</Notice></Members>
  const reply = thread ? await readThread(id, thread).catch(() => null) : null
  const last = reply?.messages.at(-1)
  return <Members title={TITLE} current="/mail">
    <PageHeading title="Drafts" back={<a href={`/mail/${id}`}>Back to the inbox</a>} lead="Write a message here. Someone who may send approves it before it goes; if you may send, it goes without waiting for anyone, after 15 seconds in which you can withdraw it." />
    <Sheet title={reply ? 'Reply' : 'New message'} id="new">
      <ActionForm action={createDraftAction} label="Save the draft" base={`/mail/${id}/drafts`}>
        <input type="hidden" name="mailbox" value={id} />
        {reply && <input type="hidden" name="thread" value={reply.id} />}
        <Field label="To" hint="One or more email addresses, separated by commas"><input name="to" type="text" autoComplete="off" required maxLength={2000} defaultValue={last?.fromAddress ?? ''} /></Field>
        <Field label="Copy to (optional)"><input name="cc" type="text" autoComplete="off" maxLength={2000} /></Field>
        <Field label="Subject"><input name="subject" type="text" autoComplete="off" required maxLength={255} defaultValue={reply ? (/^re:/i.test(reply.subject) ? reply.subject : `Re: ${reply.subject}`) : ''} /></Field>
        <Field label="Message" hint="Plain text"><textarea className="ha-area" name="body" required rows={10} maxLength={20000} /></Field>
      </ActionForm>
    </Sheet>
    <Sheet title="Your drafts" id="list">
      {list.length === 0 ? <Empty>No drafts yet.</Empty> : <Rows>{list.map((d) => <Row key={d.id} name={<a href={`/mail/${id}/drafts/${d.id}`}>{d.subject}</a>} detail={`To ${d.to}, changed ${dateTimeIn(new Date(d.updatedAt), zone)}${d.mine ? '' : ', written by someone else'}`} state={STATE_WORDS[d.state] ?? d.state} tone={d.state === 'submitted' || d.state === 'returned' || d.state === 'uncertain' || d.state === 'held' ? 'warn' : undefined} />)}</Rows>}
    </Sheet>
  </Members>
}
