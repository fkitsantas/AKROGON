// Shared 'sign in again first' sheet for pages whose acts need a sign-in from the last 15 minutes (handovers and the Installation).
// It only draws and asks; the services enforce the freshness themselves.

import { cookies } from 'next/headers'
import { CHALLENGE_COOKIE, FRESH_MS, currentPerson } from '../../../modules/auth/session'
import { Sheet } from '../../_ui/parts'
import { SignInSteps } from '../../sign-in/steps'

// Sensitive acts need a sign-in from the last 15 minutes (the engine says SIGN_IN_AGAIN). The page checks it first, so the person is asked before
// pressing a button and not after a refusal; a page left open for a while is covered by the answer of the form, which links back here.
// `next` is built by the page from an address it has validated: never from a parameter of the request.
export const stale = (person: { codeAt: Date | null }) => !person.codeAt || Math.abs(Date.now() - person.codeAt.getTime()) > FRESH_MS

/** True when the signed-in person's sign-in is older than the limit, so a page can say 'sign in again' only when it is needed. */
export const signInOld = async () => { const person = await currentPerson(false).catch(() => null); return !person || stale(person) }

/** The 'Sign in again first' box shown in place of a form when the sign-in is old (a passkey sign-in is always old for this). `next` is the page to come back to. */
export async function SignInAgain({ next, why }: { next: string; why?: string }) {
  return <Sheet title="Sign in again first" id="again">
    <p>{why ?? 'For safety, changes to a handover need a sign-in from the last 15 minutes, and yours is older.'} Sign in again with a new code below. You will come back to this same page.</p>
    <SignInSteps next={next} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} />
  </Sheet>
}
