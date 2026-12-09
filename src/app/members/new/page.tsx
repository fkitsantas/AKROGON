import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Field, PageHeading, SignedOut } from '../../_ui/parts'
import { personMay } from '../../../modules/offices/guard'
import { addMemberAction } from '../actions'

export const dynamic = 'force-dynamic'

export default async function NewMember() {
  // Display only: addMember() checks the permission again, whatever this page shows.
  if (!(await personMay('members.create', 'lodge'))) return <Members title="Add a member" current="/members"><PageHeading title="Add a member" /><SignedOut>Only someone who holds an office that may add members can open this.</SignedOut></Members>
  return <Members title="Add a member" current="/members">
    <PageHeading title="Add a member" back={<a href="/members">All members</a>} lead="Add a person who is a member of the lodge. Their degree is set separately, by an officer who may do that." />
    <ActionForm action={addMemberAction} label="Add the member">
      <Field label="First name"><input name="firstName" required maxLength={100} autoComplete="off" data-first /></Field>
      <Field label="Last name"><input name="lastName" required maxLength={100} autoComplete="off" /></Field>
      <Field label="Known as (optional)"><input name="knownAs" maxLength={100} autoComplete="off" /></Field>
      <Field label="Membership number (optional)"><input name="membershipNumber" maxLength={32} autoComplete="off" /></Field>
      <Field label="Member since (optional)" hint="Leave empty for today."><input name="startsOn" type="date" /></Field>
    </ActionForm>
  </Members>
}
