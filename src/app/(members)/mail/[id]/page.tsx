import { currentPerson } from '../../../../modules/auth/session'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { clientAccessOf } from '../../../../modules/mailbox/client-grants'
import { deletionState } from '../../../../modules/mailbox/delete'
import { listThreads, syncState } from '../../../../modules/mailbox/store'
import { dateTimeIn } from '../../../../platform/zone'
import { ActionForm } from '../../../_ui/ActionForm'
import { Empty, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../../../_ui/parts'
import { checkNowAction, retryDeletesAction } from '../actions'
import { NOT_HERE } from '../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Mail'
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

// The threads of one mailbox, newest first, 50 at a time (the "Older" link carries the keyset). Only what mailbox.view allows: a private thread is not here for anyone below level 4,
// and nothing says that one is missing. The previews are plain text; no message is drawn as a web page.
export default async function Threads({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ at?: string; after?: string }> }) {
  const { id } = await params
  const query = await searchParams
  if (!(await currentPerson().catch(() => null))) return <><PageHeading title={TITLE} /><SignedOut /></>
  const cursor = first(query.at) && first(query.after) ? { at: first(query.at), id: first(query.after) } : undefined
  const [list, state, zone, removing, ownClient] = await Promise.all([listThreads(id, cursor).catch(() => null), syncState(id).catch(() => null), lodgeZone(), deletionState(id).catch(() => null), clientAccessOf(id).catch(() => null)])
  if (!list || !state) return <><PageHeading title={TITLE} back={<a href="/mail">Back to the mailboxes</a>} /><Notice tone="warn" label="Not available.">{NOT_HERE}</Notice>{ownClient && <p><a className="btn plain" href={`/mail/${id}/client`}>Use your own mail client</a></p>}</>
  return <>
    <PageHeading title="Inbox" back={<a href="/mail">Back to the mailboxes</a>} lead={state.checkedAt ? `Last checked ${dateTimeIn(new Date(state.checkedAt), zone)}.` : 'Not checked yet. Use Check now.'} />
    {state.failures > 0 && <Notice tone="warn" label="Mail server.">The mail server is not answering, so this list may be out of date. {state.failures >= 3 ? 'Whoever connected the mailbox should check its settings.' : 'It will be tried again.'}</Notice>}
    {state.paused && <Notice label="Paused.">This mailbox is paused, so nothing new is fetched.</Notice>}
    {removing && removing.pending > 0 && <Notice label="Being deleted.">{removing.pending} deleted {removing.pending === 1 ? 'message is' : 'messages are'} hidden here and will be removed from the mail server at the next checks.</Notice>}
    {removing && removing.failed > 0 && <Notice tone="bad" label="Not removed from the mail server.">{removing.failed} deleted {removing.failed === 1 ? 'message' : 'messages'} could not be removed from the mail server. {removing.failed === 1 ? 'It stays' : 'They stay'} hidden here, and {removing.failed === 1 ? 'is' : 'are'} still on the server.{state.level >= 3 && <ActionForm action={retryDeletesAction} label="Try again" tone="plain"><input type="hidden" name="mailbox" value={id} /></ActionForm>}</Notice>}
    {ownClient && <p><a className="btn plain" href={`/mail/${id}/client`}>Use your own mail client</a></p>}
    {state.level >= 2 && <p><a className="btn plain" href={`/mail/${id}/drafts`}>Drafts and new message</a></p>}
    <ActionForm action={checkNowAction} label="Check now" tone="plain" working="Asking…"><input type="hidden" name="mailbox" value={id} /></ActionForm>
    <Sheet title="Conversations" id="threads">
      {list.threads.length === 0 ? <Empty>There is no mail to show yet.</Empty> : <Rows>{list.threads.map((t) => <Row key={t.id}
        name={<a href={`/mail/${id}/${t.id}`}>{t.subject || '(no subject)'}</a>}
        detail={`${t.fromName || t.fromAddress}, ${dateTimeIn(new Date(t.lastMessageAt), zone)}${t.messageCount > 1 ? `, ${t.messageCount} messages` : ''}`}
        state={t.unread ? 'New' : undefined} tone={t.unread ? 'warn' : undefined} />)}</Rows>}
      {list.next && <p><a className="btn plain" href={`/mail/${id}?at=${encodeURIComponent(list.next.at)}&after=${list.next.id}`}>Older conversations</a></p>}
    </Sheet>
  </>
}
