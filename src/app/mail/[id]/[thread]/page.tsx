import { currentPerson } from '../../../../modules/auth/session'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { readThread } from '../../../../modules/mailbox/store'
import { dateTimeIn } from '../../../../platform/zone'
import { Members } from '../../../_ui/Members'
import { ActionForm } from '../../../_ui/ActionForm'
import { Confirm, Notice, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'
import { deleteMessageAction, deleteThreadAction } from '../../actions'
import { NOT_HERE } from '../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Mail'

// One conversation, oldest first. What is shown is what Akrogon keeps: who, when, the subject and a plain-text preview of up to 160 characters. The full message is never drawn here
// (no web page of a message in this area; that needs the sandboxed frame, which is not built), so a message is read in the mail program until then.
export default async function Thread({ params }: { params: Promise<{ id: string; thread: string }> }) {
  const { id, thread } = await params
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} /><SignedOut /></Members>
  const [read, zone] = await Promise.all([readThread(id, thread).catch(() => null), lodgeZone()])
  const back = <a href={`/mail/${id}`}>Back to the inbox</a>
  if (!read) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} back={back} /><Notice tone="warn" label="Not available.">{NOT_HERE}</Notice></Members>
  return <Members title={TITLE} current="/mail">
    <PageHeading title={read.subject || '(no subject)'} back={back} lead={`${read.messages.length} ${read.messages.length === 1 ? 'message' : 'messages'}. Only a short preview of each is kept here.`} />
    {read.level >= 2 && <p><a className="btn plain" href={`/mail/${id}/drafts?thread=${read.id}`}>Write a reply</a></p>}
    {read.level >= 3 && <Confirm summary="Delete this whole conversation…"><p className="quiet">The messages are hidden here at once and then removed from the mail server (moved to its Trash folder where it has one). This cannot be undone from Akrogon.</p><ActionForm action={deleteThreadAction} label="Delete the conversation" tone="danger"><input type="hidden" name="mailbox" value={id} /><input type="hidden" name="thread" value={read.id} /></ActionForm></Confirm>}
    {read.messages.map((m) => <Sheet key={m.id} title={m.fromName || m.fromAddress || 'Unknown sender'} id={`m-${m.id}`}>
      <p className="quiet">{dateTimeIn(new Date(m.sentAt), zone)}{m.fromName && m.fromAddress ? `, from ${m.fromAddress}` : ''}{m.to ? `, to ${m.to}` : ''}{m.hasAttachments ? ', has an attachment' : ''}{m.seen ? '' : ', not yet read'}</p>
      <p>{m.preview ?? 'No preview is kept for this message.'}</p>
      {read.level >= 3 && <Confirm summary="Delete this message…"><ActionForm action={deleteMessageAction} label="Delete this message" tone="danger"><input type="hidden" name="mailbox" value={id} /><input type="hidden" name="message" value={m.id} /></ActionForm></Confirm>}
    </Sheet>)}
  </Members>
}
