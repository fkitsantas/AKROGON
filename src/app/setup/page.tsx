import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { currentPerson } from '../../modules/auth/session'
import { personMay } from '../../modules/offices/guard'
import { setupCookieValid } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/stage'
import { config } from '../../platform/config'
import { ensureSetupCode, ownAddress, removeSetupCode, systemChecks } from '../../platform/setup'
import { AdministratorForm, AskForm, CodeForm, RecoveryButton, RecoveryCodeForm } from '../sign-in/forms'
import { createTablesStep, enterSetupCode, saveDatabaseStep, saveEmailStep } from './actions'
import { DatabaseForm, EmailForm, SetupForm } from './forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Set up Akrogon' }
const STEPS = 6

const Heading = ({ n, title }: { n: number; title: string }) => <><h1>Set up Akrogon</h1><h2>Step {n} of {STEPS}: {title}</h2></>

function CodeScreen() {
  return <main>
    <h1>Set up Akrogon</h1>
    <p>This is a new Akrogon. To show that you look after this website, Akrogon has made a <strong>setup code</strong> for you. It is in a file on your hosting account. It is not shown on this page.</p>
    <ol>
      <li>In cPanel, open <strong>File Manager</strong>.</li>
      <li>Open the folder that holds this website, then the folder <code>shared</code>.</li>
      <li>Open the file <code>setup-code.txt</code>. Copy the line of letters and numbers in it.</li>
      <li>Paste it below.</li>
    </ol>
    <p>If you run Akrogon with Docker, the command that shows the code is in the Docker guide.</p>
    <SetupForm action={enterSetupCode} label="Continue">
      <p><label>Setup code <input name="code" autoComplete="off" spellCheck={false} maxLength={80} required /></label></p>
    </SetupForm>
  </main>
}

function Checks({ proto, host }: { proto: string | null; host: string | null }) {
  const checks = systemChecks(proto, host)
  return <main>
    <Heading n={1} title="check this website" />
    <p>Akrogon looked at the place it is running in. Nothing was sent to anyone.</p>
    <ul>
      {checks.map((c) => <li key={c.name}><strong>{c.name}: {c.ok ? 'passed' : 'needs attention'}.</strong> {c.ok ? c.text : c.fix}</li>)}
    </ul>
    {checks.some((c) => !c.ok) && <p>You can carry on, but fix what needs attention first if you can. Reload this page after each fix.</p>}
    <p>The database is checked in step 3, when you give it.</p>
    <p><a href="/setup?step=address">Next: the web address</a></p>
  </main>
}

function Address({ address }: { address: string | null }) {
  return <main>
    <Heading n={2} title="the web address" />
    {address ? <>
      <p>Akrogon answers only to the web address you give it now. Look at the address bar of your browser. It should show the address of your lodge&rsquo;s website, without <code>https://</code>.</p>
      <form method="get" action="/setup">
        <input type="hidden" name="step" value="database" />
        <p><label>Web address <input name="address" defaultValue={address} autoComplete="off" required /></label></p>
        <p><button>This is the right address</button></p>
      </form>
    </> : <p role="alert">Akrogon cannot be sure which address this page was opened at, because the hosting passes on a different one. Open this page again using the address of your website itself, and write to support@akrogon.org if this stays.</p>}
  </main>
}

const RECOVERY = (back: string) => <>
  <p>If email does not work, the person who looks after the hosting account can sign in without it. In the File Manager, open the folder <code>shared</code> and make a file called <code>recover</code>. Put the email address that should sign in on its first line, and nothing else. Then press the button. Akrogon removes that file and makes a file called <code>recover-code</code> in the same folder. Enter the code in it below. It works once, for 15 minutes.</p>
  <RecoveryButton next={back} />
  <RecoveryCodeForm next={back} />
</>

async function Administrator({ skipped }: { skipped: boolean }) {
  const person = await currentPerson().catch(() => null)
  const email = !!config().smtp
  const back = skipped ? '/setup?email=skip' : '/setup' // a skipped email step must not come back after signing in
  if (!email && !skipped) {
    return <main>
      <Heading n={5} title="email" />
      <p>Akrogon sends each person a code by email to sign them in. For that it needs a mail account of the lodge, for example one made in cPanel under <strong>Email Accounts</strong>. Akrogon sends a test message before it keeps anything.</p>
      <EmailForm action={saveEmailStep} />
      <p><a href="/setup?email=skip">Skip this for now</a>. You can still sign in with the recovery file. Akrogon will keep reminding you that email is not set up.</p>
    </main>
  }
  return <main>
    <Heading n={6} title="the Administrator" />
    {person ? <>
      <p>You are signed in as <strong>{person.email}</strong>.</p>
      <p>Nobody holds the office of Administrator yet. The Administrator looks after Akrogon: backups, updates and settings. Make this address the Administrator only if it is yours. It is recorded in the history, and setup closes for good when you do. You must have signed in within the last 15 minutes.</p>
      <AdministratorForm email={person.email} next="/settings">
        <p />
      </AdministratorForm>
    </> : <>
      <p>Sign in with your email address. Signing in proves that the address is yours.</p>
      {email ? <><AskForm next={back} /><CodeForm next={back} /></> : <p role="alert">Email is not set up, so no code can be emailed. Use the recovery file below.</p>}
      {RECOVERY(back)}
    </>}
  </main>
}

export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const now = await stage()
  if (!isOpen(now)) {
    if (now === 'closed') {
      removeSetupCode() // setup is over for good, so the code has no use
      // Somebody who has just become the Administrator and loads this page again (without JavaScript) is not met with a bare 404.
      if (await personMay('settings.view').catch(() => false)) return <main><h1>Setup is finished</h1><p>Akrogon is set up. <a href="/settings">Go to the settings</a> to finish the lodge&rsquo;s details.</p></main>
    }
    notFound() // closed for good, or in doubt: the page is not there
  }
  ensureSetupCode()
  if (!(await setupCookieValid())) return <CodeScreen />
  const h = await headers()
  const params = await searchParams
  if (now === 'config') {
    const address = ownAddress(h.get('host'), h.get('x-forwarded-host'))
    if (params.step === 'database' && address && params.address === address) {
      return <main>
        <Heading n={3} title="the database" />
        <p>Web address: <strong>{address}</strong></p>
        <p>In cPanel, open <strong>MySQL Databases</strong>. Make a new database, make a user, and add the user to the database with all privileges. Then type what you made here. Akrogon tries the database before it saves anything. The password is written only to a private file on your hosting account and is never shown again.</p>
        <DatabaseForm action={saveDatabaseStep} address={address} />
      </main>
    }
    if (params.step === 'address' || params.step === 'database') return <Address address={address} />
    return <Checks proto={h.get('x-forwarded-proto')} host={h.get('host')} />
  }
  if (now === 'tables') {
    return <main>
      <Heading n={4} title="make the tables" />
      <p>The database is saved and is empty. Akrogon now makes the tables it keeps the lodge&rsquo;s records in. This takes up to a minute. Do not close this page.</p>
      <SetupForm action={createTablesStep} label="Make the tables" busyLabel="Making the tables…" />
    </main>
  }
  return <Administrator skipped={params.email === 'skip'} />
}
