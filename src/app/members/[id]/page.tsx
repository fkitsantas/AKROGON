import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Field, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { longDay } from '../../../platform/zone'
import { personMay } from '../../../modules/offices/guard'
import { LADDER, RANKS } from '../../../modules/levels/ladder'
import { OVERRIDES } from '../../../modules/levels/titles'
import { memberDegree } from '../../../modules/levels/service'
import { memberPage } from '../../../modules/members/service'
import { ENDS_ACCESS, MOVES, REASONS } from '../../../modules/members/shared'
import { eraseMemberAction, inviteAction, changeStatusAction, setLevelAction, setTitleAction, unlinkAction, voidLevelAction } from '../actions'
import { REASON_WORDS, STATUS_WORDS } from '../messages'

export const dynamic = 'force-dynamic'

export default async function MemberPageView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // A person who may not see members, and a member who does not exist, are given the same page.
  const m = await memberPage('lodge', id).catch((error) => { if (error.message === 'FORBIDDEN' || error.code === 'NOT_FOUND') return null; throw error })
  if (!m) return <Members title="Member" current="/members"><PageHeading title="Member" /><SignedOut>This member does not exist, or you may not see the members.</SignedOut></Members>
  // Display only: changeStatus() checks the permission again, whatever this page shows.
  const moves = (await personMay('members.status', 'lodge')) ? MOVES[m.status] ?? [] : []
  const mayErase = (await personMay('members.delete', 'lodge')) && ENDS_ACCESS.includes(m.status)
  const mayLink = await personMay('members.invite', 'lodge')
  const degree = await memberDegree('lodge', id).catch(() => null)
  const maySet = !!degree?.mayVoid // display only: setLevel() and setTitle() check levels.set again
  return <Members title={m.name} current="/members">
    <PageHeading title={m.name} back={<a href="/members">All members</a>} lead={`${STATUS_WORDS[m.status] ?? m.status}${m.number ? `, number ${m.number}` : ''}${m.knownAs ? `, known as ${m.knownAs}` : ''}`} />
    {degree && <Sheet title="Degree and title">
      <p><b>{degree.degree}</b><span className="quiet"> · shown as {degree.style}{degree.chosenStyle ? ' (chosen)' : ''}</span></p>
      {degree.history.length > 0 && <ul className="rows">{degree.history.map((h) => <li key={h.id}><span>{h.voided ? <s>{h.degree}</s> : <b>{h.degree}</b>}<span className="quiet">{h.onDate ? ` ${longDay(h.onDate)}` : ''}{h.source === 'elsewhere' ? ' elsewhere' : ''}, recorded by {h.setBy}{h.setByOffice ? `, ${h.setByOffice}` : ''}{h.voided ? ', withdrawn' : ''}</span></span>
        {maySet && !h.voided && <ActionForm action={voidLevelAction} label="Withdraw" tone="danger"><input type="hidden" name="rowId" value={h.id} /><input type="hidden" name="reason" value="mistake" /></ActionForm>}</li>)}</ul>}
      {maySet && <>
        <p className="quiet">You cannot set your own degree: another officer must. Needs a sign-in from the last 15 minutes.</p>
        <ActionForm action={setLevelAction} label="Record the degree">
          <input type="hidden" name="personId" value={m.id} />
          <Field label="Degree"><select name="rank" required defaultValue=""><option value="" disabled>Choose a degree</option>{RANKS.map((r) => <option key={r} value={r}>{LADDER.lodge[r]}</option>)}</select></Field>
          <Field label="Taken in this lodge or elsewhere"><select name="source" defaultValue="here"><option value="here">In this lodge</option><option value="elsewhere">Elsewhere</option></select></Field>
          <Field label="Date (optional)"><input name="onDate" type="date" /></Field>
          <Field label="The highest degree opens that degree’s files"><label><input name="confirm" type="checkbox" value="yes" /> I mean the Installed Master degree, if I chose it</label></Field>
        </ActionForm>
        <ActionForm action={setTitleAction} label="Save the title">
          <input type="hidden" name="personId" value={m.id} />
          <Field label="Title" hint="A Grand rank cannot be worked out from the degree. A title never opens anything."><select name="title" defaultValue={degree.chosenStyle ?? ''}><option value="">As the degree suggests</option>{OVERRIDES.lodge.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        </ActionForm></>}
    </Sheet>}
    <Sheet title="Status">
      <ul className="rows">{m.history.map((h, i) => <li key={i}><span><b>{STATUS_WORDS[h.status] ?? h.status}</b><span className="quiet">from {longDay(h.startsOn)}{h.endsOn ? ` to ${longDay(h.endsOn)}` : ''}</span></span></li>)}</ul>
    </Sheet>
    {mayLink && <Sheet title="Sign-in">
      {m.linked
        ? <><p className="quiet">This record is linked to a sign-in.</p>
          <ActionForm action={unlinkAction} label="Unlink the sign-in" tone="danger"><input type="hidden" name="personId" value={m.id} /></ActionForm></>
        : ['active', 'honorary'].includes(m.status) ? <><p className="quiet">Send the member a link, to the address they sign in with. They sign in with that address and press Accept, and the record is then theirs to open. You cannot link yourself: another officer must. Needs a sign-in from the last 15 minutes.</p>
          <ActionForm action={inviteAction} label="Send the link">
            <input type="hidden" name="personId" value={m.id} />
            <Field label="Their email address"><input name="email" type="email" autoComplete="off" required /></Field>
          </ActionForm></>
        : <p className="quiet">Only a member in good standing can be invited.</p>}
    </Sheet>}
    {moves.length > 0 && <Sheet title="Change the status">
      <p className="quiet">Suspending or excluding needs a sign-in from the last 15 minutes. A Craft suspension or exclusion also suspends the member in the chapter, unless you say its authority has declared otherwise.</p>
      <ActionForm action={changeStatusAction} label="Change the status">
        <input type="hidden" name="personId" value={m.id} />
        <Field label="New status"><select name="status" required defaultValue=""><option value="" disabled>Choose the new status</option>{moves.map((s) => <option key={s} value={s}>{STATUS_WORDS[s] ?? s}</option>)}</select></Field>
        <Field label="Reason (optional)"><select name="reasonCode" defaultValue=""><option value="">No reason given</option>{REASONS.map((r) => <option key={r} value={r}>{REASON_WORDS[r]}</option>)}</select></Field>
        <Field label="From (optional)" hint="Leave empty for today."><input name="on" type="date" /></Field>
        <Field label="The chapter"><select name="chapter" defaultValue="with"><option value="with">Suspend in the chapter too</option><option value="authority_declared">Leave the chapter out: its authority has declared otherwise</option></select></Field>
      </ActionForm>
    </Sheet>}
    {mayErase && <Sheet title="Erase personal data">
      <p className="quiet">Replaces the name and removes the email, the sign-in and its sessions, and what shows when the person was online. The membership, its dates, the degrees and the history stay, with no name. It cannot be undone, needs a sign-in from the last 15 minutes, and you cannot do it for yourself. The data stays in the one backup the server keeps until a newer backup replaces it, and in any backup copy somebody has downloaded: Akrogon cannot reach those.</p>
      <ActionForm action={eraseMemberAction} label="Erase the personal data" tone="danger"><input type="hidden" name="personId" value={m.id} /></ActionForm>
    </Sheet>}
  </Members>
}
