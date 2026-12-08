import { currentPerson } from '../../modules/auth/session'
import { allowed, pilotMayAdminister, pilotPermitted } from '../../modules/offices/guard'
import { AdministratorForm, AskForm, CodeForm, RecoveryButton, RecoveryCodeForm, SignOutForm } from './forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Sign in' }

// What the pages may say depends on the person only after they have signed in: a stranger sees the same page whatever address they know.
export default async function SignIn() {
  const person = await currentPerson().catch(() => null)
  if (person) {
    const administrator = await allowed('settings.view').catch(() => false)
    const canBegin = !administrator && (await pilotPermitted()) && (await pilotMayAdminister().catch(() => false))
    return <main>
      <h1>Sign in</h1>
      <p>You are signed in as <strong>{person.email}</strong>.</p>
      {administrator ? <p>You hold the office of Administrator. <a href="/settings">Settings</a> · <a href="/backups">Backups</a> · <a href="/updates">Updates</a> · <a href="/audit">History</a></p>
        : <p>Signing in proves that this address is yours. It gives no access: the lodge must give you an office.</p>}
      {canBegin && <AdministratorForm email={person.email}>
        <h2>First Administrator</h2>
        <p>Nobody holds the office of Administrator yet. Until the setup wizard exists, you can make this address the Administrator, because the pilot secret was entered in this browser. Do it only if this is your own installation. It is recorded in the history. You must have signed in within the last 15 minutes.</p>
      </AdministratorForm>}
      <SignOutForm />
    </main>
  }
  return <main>
    <h1>Sign in</h1>
    <p>There are no passwords. Enter your email address, and Akrogon sends a code to it. The same message appears whether or not the address is known.</p>
    <AskForm />
    <CodeForm />
    <h2>If email does not work</h2>
    <p>The person who looks after the hosting account can sign in without email. In the File Manager, open the folder <code>shared</code> and make a file called <code>recover</code>. Put the email address that should sign in on its first line, and nothing else. Then press the button below. Akrogon removes that file, makes a file called <code>recover-code</code> in the same folder, and the code in it works once, for 15 minutes. It signs that address in and gives it no office.</p>
    <RecoveryButton />
    <RecoveryCodeForm />
  </main>
}
