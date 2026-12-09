import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Field, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { longDay } from '../../../platform/zone'
import { personMay } from '../../../modules/offices/guard'
import { memberPage } from '../../../modules/members/service'
import { MOVES, REASONS } from '../../../modules/members/shared'
import { inviteAction, changeStatusAction, unlinkAction } from '../actions'
import { REASON_WORDS, STATUS_WORDS } from '../messages'

export const dynamic = 'force-dynamic'

export default async function MemberPageView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // A person who may not see members, and a member who does not exist, are given the same page.
  const m = await memberPage('lodge', id).catch((error) => { if (error.message === 'FORBIDDEN' || error.code === 'NOT_FOUND') return null; throw error })
  if (!m) return <Members title="Member" current="/members"><PageHeading title="Member" /><SignedOut>This member does not exist, or you may not see the members.</SignedOut></Members>
  // Display only: changeStatus() checks the permission again, whatever this page shows.
  const moves = (await personMay('members.status', 'lodge')) ? MOVES[m.status] ?? [] : []
  const mayLink = await personMay('members.invite', 'lodge')
  return <Members title={m.name} current="/members">
    <PageHeading title={m.name} back={<a href="/members">All members</a>} lead={`${STATUS_WORDS[m.status] ?? m.status}${m.number ? `, number ${m.number}` : ''}${m.knownAs ? `, known as ${m.knownAs}` : ''}`} />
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
        <Field label="New status"><select name="status" required>{moves.map((s) => <option key={s} value={s}>{STATUS_WORDS[s] ?? s}</option>)}</select></Field>
        <Field label="Reason (optional)"><select name="reasonCode" defaultValue=""><option value="">No reason given</option>{REASONS.map((r) => <option key={r} value={r}>{REASON_WORDS[r]}</option>)}</select></Field>
        <Field label="From (optional)" hint="Leave empty for today."><input name="on" type="date" /></Field>
        <Field label="The chapter"><select name="chapter" defaultValue="with"><option value="with">Suspend in the chapter too</option><option value="authority_declared">Leave the chapter out: its authority has declared otherwise</option></select></Field>
      </ActionForm>
    </Sheet>}
  </Members>
}
