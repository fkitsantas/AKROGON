import { cookies } from 'next/headers'
import { CHALLENGE_COOKIE, currentPerson } from '../../modules/auth/session'
import { personMayAnywhere, pilotMayAdminister, pilotPermitted } from '../../modules/offices/guard'
import { config } from '../../platform/config'
import { Solo } from '../_ui/Solo'
import { LinkButton } from '../_ui/parts'
import { AdministratorForm, GoOn, SignOutForm } from './forms'
import { SignInSteps } from './steps'
import { PasskeySignIn } from './passkey'
import { RecoveryFile } from './recovery-file'
import { safeNext } from './words'

export const dynamic = 'force-dynamic'

// What the page says depends on the person only after they have signed in: a stranger sees the same page whatever address they know.
/**
 * /sign-in: the sign-in card. A stranger gets the two steps and the passkey button; a signed-in person gets their own address, and the first-Administrator button where the pilot allows it.
 * It grants nothing: a sign-in proves only that the address is the person's.
 */
export default async function SignIn({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next)
  const person = await currentPerson().catch(() => null)
  if (person) {
    const administrator = await personMayAnywhere('settings.view')
    const canBegin = !administrator && (await pilotPermitted()) && (await pilotMayAdminister().catch(() => false))
    return <Solo title="Sign in" narrow>
      {!canBegin && <GoOn href={next ?? '/home'} />}
      <h1>Sign in</h1>
      <p><span className="tickmark" aria-hidden="true">✓</span>You are signed in as <strong>{person.email}</strong>.{!canBegin && ' If this page does not move on by itself, press the button below.'}</p>
      {administrator ? <p>You hold the office of Administrator.</p>
        : <p>Signing in proves that this address is yours. It gives no access: the lodge must give you an office.</p>}
      {canBegin && <AdministratorForm email={person.email}>
        <h2>First Administrator</h2>
        <p>Nobody holds the office of Administrator yet. If this copy was not set up by the wizard, you can make this address the Administrator, because the pilot secret was entered in this browser. Do it only if this is your own installation. It is recorded in the history. You must have signed in within the last 15 minutes.</p>
      </AdministratorForm>}
      <div className="acts"><LinkButton href={next ?? '/home'}>{next ? 'Go on' : 'Go to Home'}</LinkButton><SignOutForm plain /></div>
    </Solo>
  }
  return <Solo title="Sign in" narrow>
    <SignInSteps h1 next={next} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} recovery={<RecoveryFile quiet open={!config().smtp} />} />
    <PasskeySignIn next={next} />
  </Solo>
}
