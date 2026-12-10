// Page to record who was present at a meeting, members and visitors.
// Who may use it: meetings.attend in the meeting's body; attendanceOf and recordAttendance check it. The meeting must have begun.

import { currentPerson } from '../../../../modules/auth/session'
import { getMeeting } from '../../../../modules/meetings/service'
import { attendanceOf } from '../../../../modules/meetings/summons'
import { ActionForm } from '../../../_ui/ActionForm'
import { Members } from '../../../_ui/Members'
import { Field, Notice, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'
import { recordAttendanceAction } from '../../summons-actions'
import { KIND_WORDS } from '../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Attendance'

// After the meeting: who was present. The members who said they would come are ticked until a list has been saved; saving replaces the list as a whole.
/** The attendance page (Server Component). */
export default async function Attendance({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  let m, a
  try { m = await getMeeting(id); a = await attendanceOf(id) } catch { return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><Notice tone="warn" label="Not found.">This meeting cannot be found, or you may not record its attendance.</Notice></Members> }
  const name = m.title ?? KIND_WORDS[m.kind] ?? 'Meeting', begun = new Date(a.startsAt).getTime() <= Date.now()
  return <Members title={`${TITLE}: ${name}`} current="/meetings">
    <PageHeading title={`Attendance: ${name}`} back={<a href={`/meetings/${m.id}`}>The meeting</a>} lead={a.recorded ? 'Attendance has been recorded. Saving again replaces the list.' : 'Tick everyone who was present.'} />
    {!begun && <Notice label="Not yet.">The meeting has not begun, so attendance cannot be recorded yet.</Notice>}
    {begun && m.status === 'cancelled' && <Notice tone="warn" label="Cancelled.">The meeting was cancelled, so there is no attendance to record.</Notice>}
    <Sheet title="Members" id="members">
      <ActionForm key={JSON.stringify(a.roll.map((r) => r.present))} action={recordAttendanceAction} label="Save attendance" working="Saving…">
        <input type="hidden" name="id" value={m.id} />
        <fieldset className="plain-set"><legend>Members present</legend>
          {a.roll.map((r) => <label key={r.personId} className="check"><input type="checkbox" name="present" value={r.personId} defaultChecked={a.recorded ? r.present : r.replied === 'yes'} /> <span>{r.name}{r.replied === 'yes' ? ' (said yes)' : r.replied === 'no' ? ' (said no)' : ''}</span></label>)}
        </fieldset>
        <Field label="Visitors" hint="One on each line: name, then a comma and his lodge. For example: W.Bro. J. Smith, Lodge of Peace No. 7."><textarea name="visitors" rows={4} defaultValue={a.visitors.map((v) => v.lodge ? `${v.name}, ${v.lodge}` : v.name).join('\n')} /></Field>
      </ActionForm>
    </Sheet>
  </Members>
}
