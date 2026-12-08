import { cookies } from 'next/headers'
import { CHALLENGE_COOKIE, currentPerson, isToken } from '../../../modules/auth/session'
import { invitationFor } from '../../../modules/transfers/invite'
import { Solo } from '../../_ui/Solo'
import { Notice } from '../../_ui/parts'
import { lodgeZone } from '../../../modules/lodge/zone'
import { day } from '../../handovers/words'
import { stale } from '../../handovers/SignInAgain'
import { SignInSteps } from '../../sign-in/steps'
import { SignOutForm } from '../../sign-in/forms'
import { InviteAnswer } from '../forms'

export const dynamic = 'force-dynamic'

// The page of the link in the invitation email. The token is in this address and nowhere else: it is not put in any link or in the sign-in's way back
// except this same address, the page tells the browser to send no referrer, it is never logged, and every way a link can be unusable has one answer.
// Opening the page changes nothing. Signed out, the page says nothing about the lodge, the office or the address, whatever the token.
export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const person = await currentPerson().catch(() => null)
  const view = person ? await invitationFor(token).catch(() => ({ state: 'unusable' }) as const) : ({ state: 'signed_out' } as const)
  const back = isToken(token) ? `/invite/${token}` : '/sign-in' // built from a checked token: never from a parameter of the request
  const meta = <><meta name="referrer" content="no-referrer" /><meta name="robots" content="noindex" /></>

  if (!person || view.state === 'signed_out') return <Solo title="Invitation" narrow>
    {meta}
    <h1>An invitation from your lodge</h1>
    <p>To use this invitation, sign in with the email address it was sent to. You will come back to this page.</p>
    <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} />
  </Solo>

  if (view.state === 'unusable') return <Solo title="Invitation" narrow>
    {meta}
    <h1>This invitation cannot be used</h1>
    <p>You are signed in as <strong>{person.email}</strong>.</p>
    <Notice tone="warn" label="Cannot be used.">This invitation cannot be used with this address, or it has ended. Ask the person who invited you to send it again, or sign out and sign in with the other address.</Notice>
    <div className="acts"><SignOutForm plain /></div>
  </Solo>

  return <Solo title="Invitation" narrow>
    {meta}
    <h1>{view.lodge.charAt(0).toUpperCase() + view.lodge.slice(1)} invites you to hold an office</h1>
    <dl>
      <dt>Office</dt><dd>{view.office}</dd>
      <dt>From</dt><dd>{view.effectiveAt ? day(view.effectiveAt, await lodgeZone()) : 'As soon as the lodge completes the handover'}</dd>
      <dt>Signed in as</dt><dd>{person.email}</dd>
    </dl>
    <p>Accepting gives you no access yet. The lodge gives you the office when it completes the handover, and you will have a notice. If you do not know about this, decline it or ignore it.</p>
    {stale(person)
      ? <>
        <Notice tone="warn" label="Sign in again first.">For safety, answering needs a sign-in from the last 15 minutes, and yours is older. Sign in again with a new code below. You will come back to this page.</Notice>
        <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} />
      </>
      : <InviteAnswer token={token} office={view.office} />}
  </Solo>
}
