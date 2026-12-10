import { currentPerson } from '../../../../../modules/auth/session'
import { lodgeZone } from '../../../../../modules/lodge/zone'
import { readDraft } from '../../../../../modules/mailbox/drafts'
import { dateTimeIn } from '../../../../../platform/zone'
import { ActionForm } from '../../../../_ui/ActionForm'
import { Members } from '../../../../_ui/Members'
import { ActionButton } from '../../../../_ui/ActionButton'
import { Confirm, Empty, Field, Notice, PageHeading, Sheet, SignedOut } from '../../../../_ui/parts'
import { approveDraftAction, recallDraftAction, removeAttachmentAction, releaseDraftAction, resolveDraftAction, returnDraftAction, saveDraftAction, startEditingAction, finishEditingAction, submitDraftAction, withdrawDraftAction } from '../../../draft-actions'
import { EVENT_WORDS, HELD_WORDS, MAIL_MESSAGES, NOT_HERE, STATE_WORDS } from '../../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Mail'

// One draft. What each button shows follows the person's level and the draft's state, but only as a convenience: every service checks the level, the revision it was shown and the
// state again, so a stale page changes nothing (CHANGED). Nothing is sent from this page: approving queues a job for the next check.
export default async function DraftPage({ params, searchParams }: { params: Promise<{ id: string; draft: string }>; searchParams: Promise<{ problem?: string }> }) {
  const { id, draft: draftId } = await params
  const { problem } = await searchParams
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} /><SignedOut /></Members>
  const [d, zone] = await Promise.all([readDraft(draftId).catch(() => null), lodgeZone()])
  const back = <a href={`/mail/${id}/drafts`}>Back to the drafts</a>
  if (!d) return <Members title={TITLE} current="/mail"><PageHeading title={TITLE} back={back} /><Notice tone="warn" label="Not available.">{NOT_HERE}</Notice></Members>
  const hidden = <><input type="hidden" name="draft" value={d.id} /><input type="hidden" name="revision" value={d.revision} />{d.newer && <input type="hidden" name="ack" value={d.newer.newest} />}</>
  const sendLabel = d.maySend && d.own ? (d.newer ? 'I have read the new messages, send (after 15 seconds)' : 'Send (after 15 seconds)') : 'Send for approval'
  const canEdit = d.mayEdit && (!d.lease || d.lease.mine) // one editor at a time: someone else's running lease keeps this page read-only
  const waiting = d.outbox && ['queued', 'held', 'sending', 'uncertain'].includes(d.outbox.status)
  return <Members title={TITLE} current="/mail">
    <PageHeading title={d.subject} back={back} lead={STATE_WORDS[d.state] ?? d.state} />
    {d.note && d.state === 'returned' && <Notice tone="warn" label="Sent back.">{d.note}</Notice>}
    {d.note && d.state === 'submitted' && <Notice label="Note from the author.">{d.note}</Notice>}
    {d.cautions.map((c) => <Notice key={c} tone="warn" label="Look before approving.">{c}</Notice>)}
    {d.outbox?.status === 'queued' && <Notice label="Waiting to be sent.">It is sent at the first check after {dateTimeIn(new Date(d.outbox.notBefore), zone)}. Until it starts, you can withdraw it below.</Notice>}
    {d.outbox?.status === 'held' && <Notice tone="warn" label="Held.">{HELD_WORDS[d.outbox.error ?? ''] ?? 'It was held.'} {d.maySend ? 'Release it when that is put right, or withdraw it.' : 'Someone who may send must decide.'}</Notice>}
    {d.outbox?.status === 'uncertain' && <Notice tone="bad" label="Not known whether it was sent.">The connection failed at a moment when the message may or may not have arrived. Check the sent mail of the mailbox{d.maySend ? ', then say what happened below' : '. Someone who may send must decide'}. It is never sent again by itself.</Notice>}
    {d.outbox?.status === 'failed' && <Notice tone="bad" label="Could not be sent.">The mail server did not accept it after several tries. Check the mailbox settings, then write the message again.</Notice>}

    {d.newer && <Sheet title={`New in this conversation (${d.newer.messages.length})`} id="newer">
      <p className="quiet">These came in after the draft was started. Read them before you send or approve.</p>
      {d.newer.messages.map((m, i) => <p key={i}><b>{m.fromName || m.fromAddress}</b>, {dateTimeIn(new Date(m.sentAt), zone)}<br />{m.preview ?? 'No preview is kept for this message.'}</p>)}
    </Sheet>}
    {d.outbox?.status === 'sent' && <Notice tone="ok" label="Sent.">{d.outbox.copied ? 'A copy is in the mailbox’s Sent folder.' : 'A copy has not been saved in the mailbox’s Sent folder yet.'}</Notice>}

    {d.changes.length > 0 && <Sheet title="What was changed after it was submitted" id="changes">
      <p className="quiet">Added words are underlined and removed words are struck through, and each is also announced as added or removed.</p>
      {d.changes.map((f) => <p key={f.field}><b>{f.field}:</b> {f.parts.map((part, i) => part.op === 'same' ? <span key={i}>{part.text}</span> : part.op === 'add' ? <ins key={i}><span className="sr">[added: </span>{part.text}<span className="sr">]</span></ins> : <del key={i}><span className="sr">[removed: </span>{part.text}<span className="sr">]</span></del>)}</p>)}
    </Sheet>}

    {d.mayEdit && d.lease && !d.lease.mine && <Notice tone="warn" label="Someone else is editing.">The {d.lease.office} is editing this draft. You can edit it after {dateTimeIn(new Date(d.lease.until), zone)}, or when they have saved and finished.</Notice>}
    {canEdit && d.lease?.mine && <Notice label="You are editing.">Others cannot edit until {dateTimeIn(new Date(d.lease.until), zone)}. Every save adds five minutes.</Notice>}
    {canEdit && d.lease?.mine && <ActionForm action={finishEditingAction} label="Finish editing" tone="plain"><input type="hidden" name="draft" value={d.id} /></ActionForm>}
    {canEdit && !d.lease && <ActionForm action={startEditingAction} label="Start editing, so nobody else edits at the same time" tone="plain"><input type="hidden" name="draft" value={d.id} /></ActionForm>}
    {canEdit ? <Sheet title="The message" id="edit">
      <ActionForm action={saveDraftAction} label="Save changes">
        {hidden}
        <Field label="To"><input name="to" type="text" autoComplete="off" required maxLength={2000} defaultValue={d.to} /></Field>
        <Field label="Copy to (optional)"><input name="cc" type="text" autoComplete="off" maxLength={2000} defaultValue={d.cc} /></Field>
        <Field label="Subject"><input name="subject" type="text" autoComplete="off" required maxLength={255} defaultValue={d.subject} /></Field>
        <Field label="Message" hint="Plain text"><textarea className="ha-area" name="body" required rows={12} maxLength={20000} defaultValue={d.body} /></Field>
      </ActionForm>
    </Sheet> : <Sheet title="The message" id="read">
      <p><b>To:</b> {d.to}{d.cc && <><br /><b>Copy:</b> {d.cc}</>}</p>
      <p className="quiet">{d.inReplyTo ? 'A reply.' : 'A new message.'}</p>
      <pre>{d.body}</pre>
    </Sheet>}

    <Sheet title={`Attachments (${d.files.length})`} id="files">
      {problem && <Notice tone="warn" label="Not attached.">{MAIL_MESSAGES[problem] ?? 'The file could not be attached. Nothing was changed.'}</Notice>}
      {d.files.length === 0 ? <Empty>No files are attached.</Empty> : <ul className="rows">{d.files.map((f) => <li key={f.id}>
        <span><a href={`/mail/${id}/drafts/${d.id}/attachments/${f.id}`}>{f.name}</a><span className="quiet">{Math.max(1, Math.round(f.size / 1024))} KB. It is downloaded, never opened here.</span></span>
        {canEdit && <ActionForm action={removeAttachmentAction} label={`Remove ${f.name}`} tone="plain">{hidden}<input type="hidden" name="file" value={f.id} /></ActionForm>}
      </li>)}</ul>}
      {canEdit && <form method="post" action={`/mail/${id}/drafts/${d.id}/attachments`} encType="multipart/form-data">
        <input type="hidden" name="revision" value={d.revision} />
        <Field label="Add a file" hint="PDF, Word, Excel, PowerPoint, OpenDocument, text or a picture (PNG, JPEG, GIF). Up to 10 MB in all, at most 10 files. Adding a file changes the draft: it needs approving again."><input name="file" type="file" required accept=".pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.txt,.png,.jpg,.jpeg,.gif" /></Field>
        <div className="acts"><ActionButton>Attach</ActionButton></div>
      </form>}
    </Sheet>

    <Sheet title="What you can do" id="do">
      <div className="acts">
        {(d.state === 'editing' || d.state === 'returned') && <ActionForm action={submitDraftAction} label={sendLabel}>{hidden}{!(d.maySend && d.own) && <Field label="A note for the approver (optional)"><textarea className="ha-area" name="note" rows={3} maxLength={1000} /></Field>}</ActionForm>}
        {d.state === 'submitted' && !d.maySend && <ActionForm action={recallDraftAction} label="Take it back to edit" tone="plain">{hidden}</ActionForm>}
        {d.state === 'submitted' && d.maySend && <ActionForm action={approveDraftAction} label={d.newer ? 'I have read the new messages, approve and send' : 'Approve this text and send'}>{hidden}</ActionForm>}
        {d.state === 'submitted' && d.maySend && <Confirm summary="Send it back with a note…"><ActionForm action={returnDraftAction} label="Send back" tone="plain">{hidden}<Field label="What should change?"><textarea className="ha-area" name="note" required rows={3} maxLength={1000} /></Field></ActionForm></Confirm>}
        {d.state === 'held' && d.maySend && <ActionForm action={releaseDraftAction} label={d.newer ? 'I have read the new messages, release' : 'Release'} tone="plain"><input type="hidden" name="draft" value={d.id} />{d.newer && <input type="hidden" name="ack" value={d.newer.newest} />}</ActionForm>}
        {d.outbox?.status === 'uncertain' && d.maySend && <>
          <ActionForm action={resolveDraftAction} label="It was delivered" tone="plain"><input type="hidden" name="draft" value={d.id} /><input type="hidden" name="outcome" value="delivered" /></ActionForm>
          <Confirm summary="Send it again…"><ActionForm action={resolveDraftAction} label="Send it again, with the same message number" tone="danger"><input type="hidden" name="draft" value={d.id} /><input type="hidden" name="outcome" value="again" /></ActionForm></Confirm>
        </>}
        {['editing', 'returned', 'submitted'].includes(d.state) || (waiting && d.maySend && d.outbox?.status !== 'sending' && d.outbox?.status !== 'uncertain') ? <ActionForm action={withdrawDraftAction} label={d.state === 'approved' || d.state === 'held' ? 'Withdraw, nothing will be sent' : 'Withdraw this draft'} tone="danger"><input type="hidden" name="draft" value={d.id} /></ActionForm> : null}
      </div>
    </Sheet>
    {d.history.length > 0 && <Sheet title="Record of this draft" id="history"><ul className="rows">{d.history.map((h, i) => <li key={i}><span><b>{EVENT_WORDS[h.event] ?? h.event}</b><span className="quiet">Version {h.revision}, {dateTimeIn(new Date(h.at), zone)}</span></span></li>)}</ul></Sheet>}
  </Members>
}
