// One meeting: its details and warnings, state, work to be done, minutes, and links to the summons, replies and attendance.
// Who may see it: meetings.view in the meeting's body, checked by getMeeting. The edit, summons and attendance parts follow personMay and are display only; each action's service checks again.

import { currentPerson } from '../../../modules/auth/session'
import { lodgeZone } from '../../../modules/lodge/zone'
import { getMeeting, listWorkTypes } from '../../../modules/meetings/service'
import { isBody } from '../../../modules/offices/permissions'
import { personMay } from '../../../modules/offices/guard'
import { clockIn, dayKey, longDay, zoneShort } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Empty, Field, LinkButton, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { addItemAction, moveItemAction, removeItemAction, statusAction } from '../actions'
import { MeetingForm, Warnings } from '../parts'
import { MinutesSection } from '../../minutes/MinutesSection'
import { BODY_WORDS, KIND_WORDS, STATUS_WORDS } from '../words'
import { UUID } from '../../_ui/ids'

export const dynamic = 'force-dynamic'
const MOVES: Record<string, [string, string, boolean?][]> = { planned: [['held', 'Mark as held'], ['cancelled', 'Cancel the meeting', true]], held: [['planned', 'Mark as planned again']], cancelled: [['planned', 'Plan it again']] }

/** The meeting page (Server Component). `?version=` asks for an older version of the minutes. */
export default async function Meeting({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string }> }) {
  const { id } = await params
  const asked = Number((await searchParams).version)
  const person = await currentPerson().catch(() => null)
  const gone = (label: string, text: string) => <Members title="Meeting" current="/meetings"><PageHeading title="Meeting" back={<a href="/meetings">The calendar</a>} /><Notice tone="warn" label={label}>{text}</Notice></Members>
  if (!person) return <Members title="Meeting" current="/meetings"><PageHeading title="Meeting" /><SignedOut /></Members>
  if (!UUID.test(id)) return gone('Not found.', 'There is no such meeting. Go back to the calendar.')
  let m: Awaited<ReturnType<typeof getMeeting>>
  try { m = await getMeeting(id) } catch (error) {
    const { code, message } = error as { code?: string; message?: string }
    if (code === 'NOT_FOUND' || message === 'FORBIDDEN') return gone('Not found.', 'This meeting cannot be found, or you may not see it. Go back to the calendar.')
    console.error('Meetings failed:', code ?? (error as Error).name)
    return gone('Not available now.', 'The meeting cannot be read at the moment. Try again in a minute.')
  }
  const body = isBody(m.body) ? m.body : 'lodge'
  const canEdit = await personMay('meetings.edit', body).catch(() => false)
  const canSummon = await personMay('meetings.summon', body).catch(() => false), canAttend = await personMay('meetings.attend', body).catch(() => false)
  const canDoor = m.status !== 'cancelled' && (canSummon || canAttend || await personMay('meetings.door', body).catch(() => false))
  const types = canEdit ? await listWorkTypes(body).catch(() => null) : null
  const zone = await lodgeZone()
  const name = m.title ?? KIND_WORDS[m.kind] ?? 'Meeting'
  const hidden = <><input type="hidden" name="id" value={m.id} /><input type="hidden" name="version" value={m.version} /></>
  return <Members title={`Meeting: ${name}`} current="/meetings">
    <PageHeading title={name} back={<a href={`/meetings?body=${body}`}>{BODY_WORDS[body]} calendar</a>}
      lead={<>{longDay(dayKey(m.startsAt, m.zone))}, {clockIn(m.startsAt, m.zone)} to {clockIn(m.endsAt, m.zone)}{m.place && <>, {m.place}</>}. {STATUS_WORDS[m.status]}.</>} />
    {m.warnings.length > 0 && <Notice tone="warn" label="Check this.">The meeting stands; these only ask you to look at it again. <Warnings list={m.warnings} /></Notice>}
    {m.notes && <Sheet title="Notes" id="notes"><p>{m.notes}</p></Sheet>}
    {canEdit && <Sheet title="State" id="state"><div className="acts">{MOVES[m.status]?.map(([to, label, danger]) =>
      <ActionForm key={to} action={statusAction} label={label} working="Saving…" tone={danger ? 'danger' : 'plain'}>{hidden}<input type="hidden" name="status" value={to} /></ActionForm>)}</div></Sheet>}
    {(canSummon || canAttend) && <Sheet title="Summons and attendance" id="summons"><div className="acts">
      {canSummon && <LinkButton href={`/meetings/${m.id}/summons`}>The summons</LinkButton>}
      {canAttend && <LinkButton plain href={`/meetings/${m.id}/replies`}>Replies and dinner numbers</LinkButton>}
      {canAttend && <LinkButton plain href={`/meetings/${m.id}/attendance`}>Record who was present</LinkButton>}
    </div></Sheet>}
    {canDoor && <Sheet title="At the door" id="door"><div className="acts"><LinkButton plain href={`/meetings/${m.id}/door`}>The door sheet</LinkButton></div></Sheet>}
    <Sheet title="Work to be done" id="work">
      {!m.items.length && <Empty>Nothing is planned for this meeting yet.{canEdit && ' Add the work below, for example a degree ceremony.'}</Empty>}
      {m.items.length > 0 && <ol className="rows">{m.items.map((it, i) => <li key={it.id}>
        <span><b>{it.title}</b>{it.detail && <span className="quiet">{it.detail}</span>}</span>
        {canEdit && <div className="acts" role="group" aria-label={`Actions for ${it.title}`}>
          {i > 0 && <ActionForm action={moveItemAction} label={`Move ${it.title} up`} working="Moving…" tone="plain" toastText="Moved up."><input type="hidden" name="id" value={m.id} /><input type="hidden" name="item" value={it.id} /><input type="hidden" name="direction" value="up" /></ActionForm>}
          {i < m.items.length - 1 && <ActionForm action={moveItemAction} label={`Move ${it.title} down`} working="Moving…" tone="plain" toastText="Moved down."><input type="hidden" name="id" value={m.id} /><input type="hidden" name="item" value={it.id} /><input type="hidden" name="direction" value="down" /></ActionForm>}
          <ActionForm action={removeItemAction} label={`Remove ${it.title}`} working="Removing…" tone="danger" toastText="Removed."><input type="hidden" name="id" value={m.id} /><input type="hidden" name="item" value={it.id} /></ActionForm>
        </div>}
      </li>)}</ol>}
    </Sheet>
    {canEdit && types && <Sheet title="Add work" id="add">
      <ActionForm action={addItemAction} label="Add to the meeting" working="Adding…">
        <div className="form"><input type="hidden" name="id" value={m.id} />
          <Field label="From the list"><select name="pick" defaultValue=""><option value="">Choose from the list</option>
            {types.standard.map((s) => <option key={s} value={s}>{s}</option>)}{types.own.map((t) => <option key={t.id} value={`t:${t.id}`}>{t.name}</option>)}</select></Field>
          <Field label="Or write your own" hint="Used instead of the list when you write here."><input name="own" maxLength={150} /></Field>
          <Field label="Detail" hint="Optional: who, which candidate, anything to remember."><textarea name="detail" rows={2} maxLength={2000} /></Field>
        </div>
      </ActionForm>
    </Sheet>}
    <MinutesSection meetingId={m.id} body={body} status={m.status} zone={zone} version={Number.isInteger(asked) && asked > 0 ? asked : undefined} />
    {canEdit && <Sheet title="Change the meeting" id="edit"><MeetingForm body={body} zoneName={zoneShort(m.startsAt, m.zone)} meeting={m} /></Sheet>}
    {!canEdit && <p className="quiet">You can see this meeting. Changing it is for the offices that plan meetings.</p>}
  </Members>
}
