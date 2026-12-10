// Small shared pieces of the calendar screens: the warning marker, the body switch and the meeting form used both to add and to change a meeting.

import type { ReactNode } from 'react'
import type { MeetingView } from '../../../modules/meetings/service'
import type { Body } from '../../../modules/offices/permissions'
import { dayKey } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Field, LinkButton } from '../../_ui/parts'
import { createMeetingAction, editMeetingAction } from './actions'
import { BODY_WORDS, KIND_WORDS } from './words'

// A warning is text with an icon and the rule's number, in the warning colour; never colour alone. It warns and never blocks.
/** A rule warning shown as icon, hidden label and text. Warnings never block a meeting. */
export const Warn = ({ children }: { children: ReactNode }) => <span className="state warn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false"><path d="M12 4 2.5 20h19zM12 10v4M12 17h.01" /></svg> <span className="sr">Warning: </span>{children}</span>
/** The warnings of one meeting, one marker each. */
export const Warnings = ({ list }: { list: MeetingView['warnings'] }) => <>{list.map((w) => <Warn key={w.code}>{w.text}</Warn>)}</>

// A person who belongs to both bodies chooses which calendar. The current one is marked, and is not a link.
/** Links to the other calendar; draws nothing when the person has only one. */
export function BodySwitch({ bodies, current, path, extra = '' }: { bodies: Body[]; current: Body; path: string; extra?: string }) {
  if (bodies.length < 2) return null
  return <nav aria-label="Which calendar"><div className="acts">{bodies.map((b) => b === current
    ? <span key={b} className="state" aria-current="page">{BODY_WORDS[b]} calendar</span>
    : <LinkButton key={b} plain href={`${path}?body=${b}${extra}`}>{BODY_WORDS[b]} calendar</LinkButton>)}</div></nav>
}

// One form for a new meeting and for changing one. Plain: every box is native and the page that comes back says what happened.
/** The meeting form. With `meeting` it edits (and posts the version it was drawn from); without it creates. `zoneName`: the zone's short name (GMT, BST) at the meeting's time, or now for a new meeting. */
export function MeetingForm({ body, zoneName, meeting }: { body: Body; zoneName: string; meeting?: MeetingView }) {
  const day = meeting ? dayKey(meeting.startsAt, meeting.zone) : '', clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: meeting?.zone })
  return <ActionForm key={meeting?.version} action={meeting ? editMeetingAction : createMeetingAction} label={meeting ? 'Save the meeting' : 'Put it on the calendar'} working="Saving…" base="/meetings">
    <div className="form">
      <input type="hidden" name="body" value={body} />
      {meeting && <><input type="hidden" name="id" value={meeting.id} /><input type="hidden" name="version" value={meeting.version} /></>}
      <p className="quiet">Times are in {zoneName}, the lodge&rsquo;s own time.</p>
      <Field label="Day"><input name="day" type="date" required defaultValue={day} /></Field>
      <Field label="Starts"><input name="start" type="time" required defaultValue={meeting ? clock(meeting.startsAt) : '19:00'} /></Field>
      <Field label="Ends" hint="An end before the start is on the next day."><input name="end" type="time" required defaultValue={meeting ? clock(meeting.endsAt) : '22:00'} /></Field>
      <Field label="Kind of meeting"><select name="kind" defaultValue={meeting?.kind ?? 'regular'}>{Object.entries(KIND_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Field>
      <Field label="Title" hint="Optional, for example “Installation Meeting”. At most 150 characters."><input name="title" maxLength={150} defaultValue={meeting?.title ?? ''} /></Field>
      <Field label="Place" hint="Optional."><input name="place" maxLength={200} defaultValue={meeting?.place ?? ''} /></Field>
      <Field label="Notes" hint="Optional. Members who can see the calendar read this."><textarea name="notes" rows={3} maxLength={2000} defaultValue={meeting?.notes ?? ''} /></Field>
      <Field label="Dispensation" hint="For an emergency meeting: where the dispensation is noted."><input name="dispensationNote" maxLength={300} defaultValue={meeting?.dispensationNote ?? ''} /></Field>
    </div>
  </ActionForm>
}
