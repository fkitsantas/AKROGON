import { cookies } from 'next/headers'
import { CHALLENGE_COOKIE, currentPerson, isToken } from '../../../modules/auth/session'
import { linkFor } from '../../../modules/members/link'
import { ActionForm } from '../../_ui/ActionForm'
import { Solo } from '../../_ui/Solo'
import { Notice } from '../../_ui/parts'
import { stale } from '../../(members)/handovers/SignInAgain'
import { SignInSteps } from '../../sign-in/steps'
import { SignOutForm } from '../../sign-in/forms'
import { acceptLinkAction } from '../actions'

export const dynamic = 'force-dynamic'

// The page of the link in the invitation email to link a sign-in to a record. The token is in this address and nowhere else; no referrer, no search engine. Opening the
// page changes nothing. Signed out, it says nothing about the lodge or the person, whatever the token.
export default async function Link({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const person = await currentPerson().catch(() => null)
  const back = isToken(token) ? `/link/${token}` : '/sign-in' // built from a checked token: never from a parameter of the request
  const meta = <><meta name="referrer" content="no-referrer" /><meta name="robots" content="noindex" /></>
  const steps = async () => <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} />
  if (!person) return <Solo title="Link your sign-in" narrow>{meta}<h1>An invitation from your lodge</h1><p>To use this link, sign in with the email address it was sent to. You will come back to this page.</p>{await steps()}</Solo>
  const view = await linkFor(token).catch(() => ({ state: 'unusable' }) as const)
  if (view.state === 'unusable') return <Solo title="Link your sign-in" narrow>
    {meta}
    <h1>This link cannot be used</h1>
    <p>You are signed in as <strong>{person.email}</strong>.</p>
    <Notice tone="warn" label="Cannot be used.">This link cannot be used with this address, or it has ended. Ask the officer who invited you to send it again, or sign out and sign in with the other address.</Notice>
    <div className="acts"><SignOutForm plain /></div>
  </Solo>
  return <Solo title="Link your sign-in" narrow>
    {meta}
    <h1>{view.lodge.charAt(0).toUpperCase() + view.lodge.slice(1)} invites you to link your sign-in</h1>
    <p>The record is in the name of <strong>{view.name}</strong>. If that is not you, do not accept. Signed in as {person.email}.</p>
    {stale(person)
      ? <><Notice tone="warn" label="Sign in again first.">For safety, accepting needs a sign-in from the last 15 minutes, and yours is older. Sign in again below. You will come back to this page.</Notice>{await steps()}</>
      : <ActionForm action={acceptLinkAction} label="Accept">
        <input type="hidden" name="token" value={token} />
      </ActionForm>}
    <p className="quiet">Accepting also signs you out of your other browsers. If you do not know about this, ignore it.</p>
  </Solo>
}
