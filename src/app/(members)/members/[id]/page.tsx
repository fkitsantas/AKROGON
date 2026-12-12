// One member's page: status history, degree and title, sign-in link, contact details and erasure, each in its own sheet.
// Who may see it: members.view in the body, checked by memberPage. A person who may not, and a member who does not exist, get the same page.
// Every form posts to a thin action in ../actions.ts, whose service checks the permission again; the sheets shown here are display only.

import { ActionForm } from '../../../_ui/ActionForm'
import { BodyTabs } from '../../../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../../../_ui/body'
import { Confirm, Field, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'
import { longDay } from '../../../../platform/zone'
import { personMay } from '../../../../modules/offices/guard'
import { LADDER, RANKS, rankName } from '../../../../modules/levels/ladder'
import { OVERRIDES } from '../../../../modules/levels/titles'
import { memberDegree } from '../../../../modules/levels/service'
import { getContacts } from '../../../../modules/members/contacts'
import { memberPage } from '../../../../modules/members/service'
import { ENDS_ACCESS, MOVES, REASONS } from '../../../../modules/members/shared'
import { signInOld } from '../../handovers/SignInAgain'
import { eraseMemberAction, inviteAction, setContactsAction, changeStatusAction, setLevelAction, setTitleAction, unlinkAction, voidLevelAction } from '../actions'
import { REASON_WORDS, REASON_WORDS_CHAPTER, STATUS_WORDS } from '../messages'

export const dynamic = 'force-dynamic'

/** The member page (Server Component). `?body=` chooses the body whose membership is shown. */
export default async function MemberPageView({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ body?: string }> }) {
  const { id } = await params
  const { body, bodies } = await bodyChoice(searchParams)
  const reasons = body === 'chapter' ? REASON_WORDS_CHAPTER : REASON_WORDS
  const back = <a href={hrefIn('/members', body)}>All members</a>
  const field = <input type="hidden" name="body" value={body} />
  // A person who may not see members, and a member who does not exist, are given the same page.
  const m = await memberPage(body, id).catch((error) => { if (error.message === 'FORBIDDEN' || error.code === 'NOT_FOUND') return null; throw error })
  if (!m) return <><PageHeading title="Member" back={back} /><SignedOut>This member does not exist, or you may not see the members.</SignedOut></>
  // Display only: changeStatus() checks the permission again, whatever this page shows.
  const moves = (await personMay('members.status', body)) ? MOVES[m.status] ?? [] : []
  const mayErase = (await personMay('members.delete', body)) && ENDS_ACCESS.includes(m.status)
  const mayLink = await personMay('members.invite', body)
  const contacts = await getContacts(body, id).catch(() => null) // only with members.contact.view, and only when the body keeps them
  const degree = await memberDegree(body, id).catch(() => null)
  const old = await signInOld()
  const maySet = !!degree?.mayVoid // display only: setLevel() and setTitle() check levels.set again
  return <>
    <PageHeading title={m.name} back={back} lead={`${STATUS_WORDS[m.status] ?? m.status}${m.number ? `, number ${m.number}` : ''}${m.knownAs ? `, known as ${m.knownAs}` : ''}`} />
    <BodyTabs bodies={bodies} body={body} path={`/members/${id}`} label="Which body" />
    {degree && <Sheet title="Degree and title">
      <p>{degree.history.length === 0 && <b>{degree.degree}</b>}<span className="quiet">{degree.history.length === 0 ? ' · ' : ''}shown as {degree.style}{degree.chosenStyle ? ' (chosen)' : ''}</span></p>
      {degree.history.length > 0 && <ul className="rows">{degree.history.map((h) => <li key={h.id}><span>{h.voided ? <s>{h.degree}</s> : <b>{h.degree}</b>}<span className="quiet">{h.onDate ? ` ${longDay(h.onDate)}` : ''}{h.source === 'elsewhere' ? ' elsewhere' : ''}, recorded by {h.setBy}{h.setByOffice ? `, ${h.setByOffice}` : ''}{h.voided ? ', withdrawn' : ''}</span></span>
        {maySet && !h.voided && <ActionForm action={voidLevelAction} label={`Withdraw ${h.degree}`} tone="danger">{field}<input type="hidden" name="rowId" value={h.id} /><input type="hidden" name="reason" value="mistake" /></ActionForm>}</li>)}</ul>}
      {maySet && <>
        {(m.own || old) && <p className="quiet">{m.own ? 'You cannot set your own degree: another officer must. ' : ''}{old && 'Needs a sign-in from the last 15 minutes.'}</p>}
        <ActionForm action={setLevelAction} label="Record the degree">
          {field}<input type="hidden" name="personId" value={m.id} />
          <Field label="Degree"><select name="rank" required defaultValue=""><option value="" disabled>Choose a degree</option>{RANKS.map((r) => <option key={r} value={r}>{LADDER[body][r]}</option>)}</select></Field>
          <Field label={`Taken in this ${body} or elsewhere`}><select name="source" defaultValue="here"><option value="here">In this {body}</option><option value="elsewhere">Elsewhere</option></select></Field>
          <Field label="Date (optional)"><input name="onDate" type="date" /></Field>
          <div className="field"><span className="hint">The highest degree opens that degree’s files.</span><label className="check"><input name="confirm" type="checkbox" value="yes" /> <span>I mean the {rankName(body, 4)} degree, if I chose it</span></label></div>
        </ActionForm>
        <ActionForm action={setTitleAction} label="Save the title">
          {field}<input type="hidden" name="personId" value={m.id} />
          <Field label="Title" hint="A Grand rank cannot be worked out from the degree. A title never opens anything."><select name="title" defaultValue={degree.chosenStyle ?? ''}><option value="">As the degree suggests</option>{OVERRIDES[body].map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
        </ActionForm></>}
    </Sheet>}
    <Sheet title="Status">
      <ul className="rows">{m.history.map((h, i) => <li key={i}><span><b>{STATUS_WORDS[h.status] ?? h.status}</b><span className="quiet">from {longDay(h.startsOn)}{h.endsOn ? ` to ${longDay(h.endsOn)}` : ''}</span></span></li>)}</ul>
    </Sheet>
    {mayLink && <Sheet title="Sign-in">
      {m.linked
        ? <><p className="quiet">This record is linked to a sign-in.</p>
          <ActionForm action={unlinkAction} label="Unlink the sign-in" tone="danger">{field}<input type="hidden" name="personId" value={m.id} /></ActionForm></>
        : ['active', 'honorary'].includes(m.status) ? <><p className="quiet">Send the member a link, to the address they sign in with. They sign in with that address and press Accept, and the record is then theirs to open.{m.own && ' You cannot link yourself: another officer must.'}{old && ' Needs a sign-in from the last 15 minutes.'}</p>
          <ActionForm action={inviteAction} label="Send the link">
            {field}<input type="hidden" name="personId" value={m.id} />
            <Field label="Their email address"><input name="email" type="email" autoComplete="off" required /></Field>
          </ActionForm></>
        : <p className="quiet">Only a member in good standing can be invited.</p>}
    </Sheet>}
    {moves.length > 0 && <Sheet title="Change the status">
      {(old || m.inChapter) && <p className="quiet">{old && 'Suspending or excluding needs a sign-in from the last 15 minutes. '}{m.inChapter && 'A Craft suspension or exclusion also suspends the member in the chapter, unless you say its authority has declared otherwise.'}</p>}
      <ActionForm action={changeStatusAction} label="Change the status">
        {field}<input type="hidden" name="personId" value={m.id} />
        <Field label="New status"><select name="status" required defaultValue=""><option value="" disabled>Choose the new status</option>{moves.map((s) => <option key={s} value={s}>{STATUS_WORDS[s] ?? s}</option>)}</select></Field>
        <Field label="Reason (optional)"><select name="reasonCode" defaultValue=""><option value="">No reason given</option>{REASONS.map((r) => <option key={r} value={r}>{reasons[r]}</option>)}</select></Field>
        <Field label="From (optional)" hint="Leave empty for today."><input name="on" type="date" /></Field>
        {m.inChapter && <Field label="The chapter"><select name="chapter" defaultValue="with"><option value="with">Suspend in the chapter too</option><option value="authority_declared">Leave the chapter out: its authority has declared otherwise</option></select></Field>}
      </ActionForm>
    </Sheet>}
    {contacts?.on && <Sheet title="Phone and address">
      <ActionForm action={setContactsAction} label="Save the contact details">{field}<input type="hidden" name="personId" value={m.id} />
        <Field label="Phone (optional)"><input name="phone" type="tel" maxLength={40} defaultValue={contacts.phone ?? ''} autoComplete="off" /></Field>
        <Field label="Address (optional)"><textarea name="address" rows={3} maxLength={400} defaultValue={contacts.address ?? ''} autoComplete="off" /></Field>
      </ActionForm>
    </Sheet>}
    {mayErase && <Sheet title="Erase personal data">
      <p className="quiet">Replaces the name and removes the email, the sign-in and its sessions, and what shows when the person was online. The membership, its dates, the degrees and the history stay, with no name. It cannot be undone{old && ' and needs a sign-in from the last 15 minutes'}{m.own && ', and you cannot do it for yourself'}. The data stays in the one backup the server keeps until a newer backup replaces it, and in any backup copy somebody has downloaded: Akrogon cannot reach those.</p>
      <Confirm summary="Erase personal data…"><p>This erases the personal data of {m.name} for good.</p>
        <ActionForm action={eraseMemberAction} label="Erase the personal data" tone="danger">{field}<input type="hidden" name="personId" value={m.id} /></ActionForm></Confirm>
    </Sheet>}
  </>
}
