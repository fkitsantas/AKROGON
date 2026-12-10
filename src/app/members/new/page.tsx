// Form to add one member to a body, with a list of members of the other body who can be added without typing them again.
// Who may use it: members.create in the body. The page checks only to decide what to show; addMember checks again.
// The action (addMemberAction) is thin.

import { ActionForm } from '../../_ui/ActionForm'
import { BodyTabs } from '../../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../../_ui/body'
import { Members } from '../../_ui/Members'
import { Field, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { suggestMembers } from '../../../modules/members/service'
import { personMay } from '../../../modules/offices/guard'
import { addMemberAction } from '../actions'

export const dynamic = 'force-dynamic'

/** The add-member page (Server Component). */
export default async function NewMember({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  const other = body === 'lodge' ? 'chapter' : 'lodge'
  // Display only: addMember() checks the permission again, whatever this page shows.
  if (!(await personMay('members.create', body))) return <Members title="Add a member" current="/members"><PageHeading title="Add a member" /><SignedOut>Only someone who holds an office that may add members can open this.</SignedOut></Members>
  const suggestions = await suggestMembers(body) // members of the other body, offered so that nobody is added twice
  return <Members title="Add a member" current="/members">
    <PageHeading title="Add a member" back={<a href={hrefIn('/members', body)}>All members</a>} lead={`Add a person who is a member of the ${body}. Their degree is set separately, by an officer who may do that.`} />
    <BodyTabs bodies={bodies} body={body} path="/members/new" label="Which body" />
    <ActionForm action={addMemberAction} label="Add the member" base="/members" suffix={body === 'lodge' ? '' : `?body=${body}`}>
      <input type="hidden" name="body" value={body} />
      <Field label="First name"><input name="firstName" required maxLength={100} autoComplete="off" data-first /></Field>
      <Field label="Last name"><input name="lastName" required maxLength={100} autoComplete="off" /></Field>
      <Field label="Known as (optional)"><input name="knownAs" maxLength={100} autoComplete="off" /></Field>
      <Field label="Membership number (optional)"><input name="membershipNumber" maxLength={32} autoComplete="off" /></Field>
      <Field label="Member since (optional)" hint="Leave empty for today."><input name="startsOn" type="date" /></Field>
    </ActionForm>
    {suggestions.length > 0 && <Sheet title="Already a member of another body">
      <p className="quiet">These people are members of the {other} but not yet of the {body}. Adding one makes the same person a member of the {body} too; the {other} does not change.</p>
      <ul className="rows">{suggestions.map((x) => <li key={x.personId}><span><b>{x.style} {x.name}</b>{x.email && <span className="quiet">{x.email}</span>}</span>
        <ActionForm action={addMemberAction} label={`Add ${x.name} to the ${body}`} base="/members" suffix={body === 'lodge' ? '' : `?body=${body}`}><input type="hidden" name="body" value={body} /><input type="hidden" name="personId" value={x.personId} /></ActionForm></li>)}</ul>
    </Sheet>}
  </Members>
}
