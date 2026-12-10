import { cookies } from 'next/headers'
import { CHALLENGE_COOKIE, currentPerson, isToken } from '../../../modules/auth/session'
import { invitationFor } from '../../../modules/transfers/invite'
import { Solo } from '../../_ui/Solo'
import { Notice } from '../../_ui/parts'
import { lodgeZone } from '../../../modules/lodge/zone'
import { day } from '../../(members)/handovers/words'
import { stale } from '../../(members)/handovers/SignInAgain'
import { SignInSteps } from '../../sign-in/steps'
import { SignOutForm } from '../../sign-in/forms'
import { InviteAnswer } from '../forms'

export const dynamic = 'force-dynamic'

// The page of the link in the invitation email. The token is in this address and nowhere else: it is not put in any link or in the sign-in's way back
// except this same address, the page tells the browser to send no referrer, it is never logged, and every way a link can be unusable has one answer.
// Opening the page changes nothing. Signed out, the page says nothing about the lodge, the office or the address, whatever the token.
/**
 * The invitation page (`/invite/[token]`): the link in the invitation email. Permission: the signed-in person, checked by invitationFor(); signed out,
 * the page only asks them to sign in with the invited address. Every unusable link gets the same answer. Opening it changes nothing.
 */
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

  const title = `${view.lodge.charAt(0).toUpperCase() + view.lodge.slice(1)} invites you to be ${view.office}`
  if (view.state === 'expired') return <Solo title="Invitation" narrow>
    {meta}
    <h1>This invitation has expired</h1>
    <p>{view.lodge.charAt(0).toUpperCase() + view.lodge.slice(1)} invited you ({person.email}) to be {view.office}, but the link has run out. Nothing was changed.</p>
    <Notice tone="warn" label="What to do.">Ask {view.invitedBy ? <strong>{view.invitedBy}</strong> : 'the person who invited you'} to send the invitation again. The new email has a new link.</Notice>
  </Solo>

  const zone = await lodgeZone()
  const intro = <>
    <h1>{title}</h1>
    <dl>
      <dt>Invited by</dt><dd>{view.invitedBy ?? 'The lodge'}</dd>
      <dt>You would hold it</dt><dd>{view.effectiveAt ? `From ${day(view.effectiveAt, zone)}` : 'As soon as the lodge completes the handover'}</dd>
      <dt>Signed in as</dt><dd>{person.email}</dd>
    </dl>
    <p>Accepting does not give you the office yet: the lodge does that when it completes the handover.</p>
  </>
  const after = <p className="quiet">You will have a notice when it is done. If you do not know about this, decline it or ignore it.</p>
  return <Solo title="Invitation" narrow>
    {meta}
    {stale(person)
      ? <>
        {intro}
        <Notice tone="warn" label="Sign in again first.">For safety, answering needs a sign-in from the last 15 minutes, and yours is older. Sign in again with a new code below. You will come back to this page.</Notice>
        <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} />
      </>
      : <InviteAnswer token={token} office={view.office} intro={intro} after={after} />}
  </Solo>
}
