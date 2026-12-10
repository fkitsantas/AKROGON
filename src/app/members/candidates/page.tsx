import { Fragment } from 'react'
// Candidates for membership of one body: who proposed and seconded them, the outcome the body reached, and the step that makes an elected candidate a member.
// Who may see it: candidates.manage in the body, checked by listCandidates; this page only renders. Akrogon holds no ballot, it records the result.
// Actions stay thin (../actions.ts); the service checks the permission again.

import { ActionForm } from '../../_ui/ActionForm'
import { BodyTabs } from '../../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../../_ui/body'
import { Members } from '../../_ui/Members'
import { Confirm, Empty, Field, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { dayKey, longDay } from '../../../platform/zone'
import { listCandidates } from '../../../modules/members/candidates'
import { listMembers } from '../../../modules/members/service'
import { listMeetings } from '../../../modules/meetings/service'
import { KIND_WORDS } from '../../meetings/words'
import { addCandidateAction, initiateAction, recordOutcomeAction, removeCandidateAction } from '../actions'

export const dynamic = 'force-dynamic'
const TITLE = 'Candidates'
const OUTCOME = { pending: 'Waiting for the outcome', elected: 'Elected', not_elected: 'Not elected', withdrawn: 'Withdrew' } as const

/** The candidates page (Server Component). */
export default async function CandidatesPage({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  // The service decides who may see this: nothing is shown to anyone it refuses.
  const list = await listCandidates(body).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!list) return <Members title={TITLE} current="/members"><PageHeading title={TITLE} /><SignedOut>Only someone who holds an office that keeps the candidates can open this.</SignedOut></Members>
  const members = (await listMembers(body, { status: 'active' }).catch(() => ({ rows: [] }))).rows
  const now = Date.now() // the meeting the body decided at is one that has begun, the latest first
  const meetings = (await listMeetings(body).catch(() => [])).filter((m) => Date.parse(m.startsAt) <= now).reverse()
  const suffix = body === 'lodge' ? '' : `?body=${body}`
  const make = body === 'chapter' ? 'Exalt as a member' : 'Initiate as a member'
  return <Members title={TITLE} current="/members">
    <PageHeading title={TITLE} back={<a href={hrefIn('/members', body)}>All members</a>} lead={`People proposed for membership of the ${body}. Akrogon does not hold a ballot: the ${body} decides among itself, and the outcome it reached is recorded here. A person who is not elected, or who withdraws, loses their name and address when the outcome is recorded.`} />
    <BodyTabs bodies={bodies} body={body} path="/members/candidates" label="Which body" />
    <Sheet title="Propose a candidate">
      <ActionForm action={addCandidateAction} label="Record the candidate" base="/members/candidates" suffix={suffix}>
        <input type="hidden" name="body" value={body} />
        <Field label="First name"><input name="firstName" required maxLength={100} autoComplete="off" /></Field>
        <Field label="Last name"><input name="lastName" required maxLength={100} autoComplete="off" /></Field>
        <Field label="Email address (optional)"><input name="email" type="email" maxLength={254} autoComplete="off" /></Field>
        <Field label="Proposer"><select name="proposerId" required><option value="">Choose a member</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Seconder"><select name="seconderId" required><option value="">Choose a member</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Meeting (optional)" hint="The meeting at which the body decided, if it is in the calendar."><select name="meetingId"><option value="">None yet</option>{meetings.map((m) => <option key={m.id} value={m.id}>{longDay(dayKey(new Date(m.startsAt), m.zone))}: {m.title ?? KIND_WORDS[m.kind] ?? m.kind}</option>)}</select></Field>
      </ActionForm>
    </Sheet>
    <Sheet title="The candidates" id="candidates-list">
      {list.length === 0 ? <Empty>There are no candidates.</Empty> : <ul className="rows">{list.map((c) => { const who = c.name ?? 'the candidate'; return <li key={c.id}>
        <span><b>{c.name ?? 'Name deleted'}</b><span className="quiet">{[OUTCOME[c.outcome as keyof typeof OUTCOME], c.decidedOn && `on ${longDay(c.decidedOn)}`, c.proposer && `proposed by ${c.proposer}`, c.seconder && `seconded by ${c.seconder}`, c.meetingDay && `meeting ${longDay(c.meetingDay)}`, c.initiated && 'made a member'].filter(Boolean).join(', ')}</span></span>
        {c.outcome === 'pending' && <span className="acts">{(['elected', 'not_elected', 'withdrawn'] as const).map((o) => {
          const form = <ActionForm action={recordOutcomeAction} label={`Record: ${OUTCOME[o].toLowerCase()}, ${who}`} tone={o === 'elected' ? 'plain' : 'danger'} base="/members/candidates" suffix={suffix}><input type="hidden" name="body" value={body} /><input type="hidden" name="candidateId" value={c.id} /><input type="hidden" name="outcome" value={o} /></ActionForm>
          // Not elected or withdrew: the name and address are deleted, so the act is behind a confirmation.
          return o === 'elected' ? <Fragment key={o}>{form}</Fragment> : <Confirm key={o} summary={`${OUTCOME[o]}…`}><p>{who} loses their name and address when this is recorded. It cannot be undone.</p>{form}</Confirm>
        })}</span>}
        {c.outcome === 'elected' && !c.initiated && <span className="acts"><ActionForm action={initiateAction} label={`${make}: ${who}`} base="/members" suffix={suffix}><input type="hidden" name="body" value={body} /><input type="hidden" name="candidateId" value={c.id} /></ActionForm><ActionForm action={removeCandidateAction} label={`Remove ${who}`} tone="plain"><input type="hidden" name="body" value={body} /><input type="hidden" name="candidateId" value={c.id} /></ActionForm></span>}
        {c.outcome === 'pending' && <span className="acts"><ActionForm action={removeCandidateAction} label={`Remove ${who}`} tone="plain"><input type="hidden" name="body" value={body} /><input type="hidden" name="candidateId" value={c.id} /></ActionForm></span>}
      </li>})}</ul>}
    </Sheet>
  </Members>
}
