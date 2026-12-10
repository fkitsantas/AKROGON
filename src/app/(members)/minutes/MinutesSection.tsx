// The Minutes section drawn inside a meeting's page: start the minutes, read a version, save, correct, confirm, set who may read them, make the PDF.
// Display only: everything is read through the minutes service, which returns nothing the person may not read, and every action checks minutes.manage and the degree again.

import { getMinutes, minutesOfMeeting, confirmChoices } from '../../../modules/minutes/service'
import { rankName } from '../../../modules/levels/ladder'
import { personMay } from '../../../modules/offices/guard'
import type { Body } from '../../../modules/offices/permissions'
import { dayKey, longDay } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Empty, Field, Sheet } from '../../_ui/parts'
import { confirmMinutesAction, degreeMinutesAction, draftMinutesAction, pdfMinutesAction, saveMinutesAction } from './actions'
import { HEAD_WORDS, STATUS_WORDS } from './words'

// The Minutes section of a meeting's page. Display only: everything shown is read through the service, which gives nothing a person may not see, and every action checks again.
// Without JavaScript the forms post and the page comes back with the answer. `version` is the older version a Secretary asked to read (?version=2).
const stamp = (iso: string, zone: string) => longDay(dayKey(new Date(iso), zone))
/** The degree choice for who may read the minutes, worded for the body. */
const Degrees = ({ body, id, value }: { body: Body; id: string; value?: number }) => <select id={id} name="minRank" defaultValue={value ?? 3}>{[1, 2, 3, 4].map((r) => <option key={r} value={r}>{rankName(body, r)} and above</option>)}</select>

/** Server Component. Draws nothing when there are no minutes and the person may not manage them. */
export async function MinutesSection({ meetingId, body, status, zone, version }: { meetingId: string; body: Body; status: string; zone: string; version?: number }) {
  const manage = await personMay('minutes.manage', body).catch(() => false)
  const found = await minutesOfMeeting(meetingId).catch(() => null)
  const m = found ? await getMinutes(found.id, version).catch(() => null) : null
  if (!m) {
    if (!manage) return null
    // Minutes exist but cannot be read now: never offer to start them again.
    if (found) return <Sheet title="Minutes" id="minutes"><Empty>The minutes cannot be read now.</Empty></Sheet>
    return <Sheet title="Minutes" id="minutes">
      {status !== 'held' ? <Empty>The minutes can be started once the meeting is marked as held.</Empty> :
        <ActionForm action={draftMinutesAction} label="Start the minutes" working="Saving…">
          <input type="hidden" name="meeting" value={meetingId} />
          <Field label="Minutes" id="mn-text" hint="Plain text. A blank line starts a new paragraph. Every save is kept as a version."><textarea id="mn-text" name="text" rows={14} maxLength={15000} required /></Field>
          <Field label="Who may read them" id="mn-rank" hint="Members of this body at this degree or above, once the minutes are confirmed."><Degrees body={body} id="mn-rank" /></Field>
        </ActionForm>}
    </Sheet>
  }
  const choices = manage && m.status === 'draft' ? await confirmChoices(m.id).catch(() => null) : null
  const older = version !== undefined && m.version !== m.versions.at(-1)?.number
  return <Sheet title="Minutes" id="minutes">
    <p className="quiet">{STATUS_WORDS[m.status]}. Read by members of the {body} at {rankName(body, m.minRank)} and above{m.confirmedAt && <>. Confirmed on {stamp(m.confirmedAt, zone)}</>}.</p>
    {older && <p role="status"><b>This is version {m.version}, an earlier one.</b> <a href="?#minutes">Back to the current version</a></p>}
    <div aria-label={`Minutes, version ${m.version}`} role="region">{m.text.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div>
    {m.pdfFileId && <p><a className="btn plain" href={`/files/${m.pdfFileId}/download`}>Download the PDF</a></p>}
    {m.canManage && <>
      {!older && <ActionForm action={saveMinutesAction} label={m.status === 'confirmed' ? 'Save the correction' : 'Save a new version'} working="Saving…">
        <input type="hidden" name="id" value={m.id} />
        <Field label={m.status === 'confirmed' ? 'Corrected minutes' : 'Minutes'} id="mn-edit"><textarea id="mn-edit" name="text" rows={14} maxLength={15000} required defaultValue={m.text} /></Field>
        {m.status === 'confirmed' && <Field label="Why is it corrected?" id="mn-why" hint="Shown with the version. The earlier versions stay."><input id="mn-why" name="reason" maxLength={300} required /></Field>}
      </ActionForm>}
      {choices && (choices.meetings.length === 0 ? <Empty>To confirm these minutes, the next meeting must be held and marked as held.</Empty> :
        <ActionForm action={confirmMinutesAction} label="Confirm the minutes" working="Confirming…">
          <input type="hidden" name="id" value={m.id} />
          <input type="hidden" name="confirmingMeetingId" value={choices.meetings[0]!.id} />
          <p>The next meeting, on {stamp(choices.meetings[0]!.startsAt, zone)}{choices.meetings[0]!.title ? `, ${choices.meetings[0]!.title}` : ''}, approves them.</p>
          <Field label={`The ${HEAD_WORDS[body]} who presided`} id="mn-chair"><select id="mn-chair" name="chairPersonId" required defaultValue=""><option value="" disabled>Choose a member</option>{choices.people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        </ActionForm>)}
      <ActionForm action={degreeMinutesAction} label="Change who may read them" working="Saving…" tone="plain">
        <input type="hidden" name="id" value={m.id} />
        <Field label="Degree" id="mn-deg"><Degrees body={body} id="mn-deg" value={m.minRank} /></Field>
      </ActionForm>
      {m.status === 'confirmed' && <ActionForm action={pdfMinutesAction} label={m.pdfFileId ? 'Make the PDF again' : 'Make the PDF'} working="Making…" tone="plain"><input type="hidden" name="id" value={m.id} /></ActionForm>}
      <h3>Versions</h3>
      <ol className="rows">{m.versions.map((v) => <li key={v.number}><span><b>Version {v.number}</b><span className="quiet">{v.authorName}, {v.authorOffice}, {stamp(v.createdAt, zone)}{v.reason && <>. Reason: {v.reason}</>}</span></span>
        {v.number !== m.version && <a href={`?version=${v.number}#minutes`}>Read it</a>}</li>)}</ol>
    </>}
  </Sheet>
}
