import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { CHALLENGE_COOKIE, currentPerson } from '../../modules/auth/session'
import { personMay } from '../../modules/offices/guard'
import { setupCookieValid } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/stage'
import { config } from '../../platform/config'
import { behindProxy, ensureSetupCode, ownAddress, removeSetupCode, systemChecks } from '../../platform/setup'
import { getSettings } from '../../modules/lodge/service'
import { AdministratorForm } from '../sign-in/forms'
import { SignInSteps } from '../sign-in/steps'
import { RecoveryFile } from '../sign-in/recovery-file'
import { createTablesStep, enterSetupCode, saveDatabaseStep, saveEmailStep } from './actions'
import { LinkButton, Notice, Row } from '../_ui/parts'
import { lastTick } from '../settings/cron'
import { Remaining, finished, todoFrom } from '../settings/remaining'
import { CodeForm, DatabaseForm, EmailForm, SetupForm } from './forms'
import { Frame, How } from './frame'

export const dynamic = 'force-dynamic'
const STEPS = 6 // the number in "Step 3 of 6"; the names are in frame.tsx

// Each screen has its own title (the tab, and what a screen reader says first) and an h1 that names it.
const Heading = ({ n, title }: { n?: number; title: string }) => {
  const text = n ? `Step ${n} of ${STEPS}: ${title}` : title
  return <><title>{`${text} - Set up Akrogon`}</title><h1>{text}</h1></>
}
const Back = ({ href, text }: { href: string; text: string }) => <div className="acts"><a href={href}>{text}</a></div>

function CodeScreen() {
  return <Frame>
    <Heading title="Enter the setup code" />
    <p>This is a new Akrogon. To show that you look after this website, Akrogon has made a <strong>setup code</strong> for you. It is in a file on your hosting account. It is not shown on this page.</p>
    <How title="How to find the code in cPanel" open>
      <ol>
        <li>In cPanel, open <strong>File Manager</strong>.</li>
        <li>Open the folder that Akrogon was uploaded to. It is the folder that contains a folder called <code>shared</code>. Open <code>shared</code>.</li>
        <li>Right-click the file <code>setup-code.txt</code> and choose <strong>View</strong> (or double-click it). Copy the line of letters and numbers in it.</li>
        <li>Paste it into the box below.</li>
      </ol>
    </How>
    <p className="quiet">If you run Akrogon with Docker, the command that shows the code is in the Docker guide.</p>
    <CodeForm action={enterSetupCode} />
  </Frame>
}

function Checks({ proto, host }: { proto: string | null; host: string | null }) {
  const checks = systemChecks(proto, host)
  return <Frame at={1}>
    <Heading n={1} title="check this website" />
    <p>Akrogon looked at the place it is running in. Nothing was sent to anyone.</p>
    <ul className="rows">
      {checks.map((c) => <Row key={c.name} name={<>{c.name}: {c.ok ? 'passed' : 'needs attention'}.</>} detail={c.ok ? c.text : c.fix} state={c.ok ? undefined : 'Fix this'} tone="warn" />)}
    </ul>
    {checks.some((c) => !c.ok) && <p>You can carry on, but fix what needs attention first if you can. Reload this page after each fix.</p>}
    <p className="quiet">The database is checked in step 3, when you give it.</p>
    <div className="acts"><LinkButton href="/setup?step=address">Next: the web address</LinkButton></div>
  </Frame>
}

function Address({ address }: { address: string | null }) {
  return <Frame at={2}>
    <Heading n={2} title="the web address" />
    {address ? <>
      <p>Akrogon answers only to the web address it is set up for. This page was opened at:</p>
      <p className="address"><strong>{address}</strong></p>
      <p>If that is the address of your lodge&rsquo;s website, press the button.</p>
      <form method="get" action="/setup">
        <input type="hidden" name="step" value="database" />
        <input type="hidden" name="address" value={address} />
        <div className="acts"><button>This is the right address</button><a href="/setup">Back to the checks</a></div>
      </form>
    </> : <>
      <Notice tone="bad" label="Problem:" role="alert">Akrogon cannot be sure of the address of your website from this page. The hosting passes on a different address, or one that only names the computer itself (such as localhost, a number or a port). Open this page again using the address of your website, for example https://www.your-lodge.org/setup, and write to support@akrogon.org if this stays.</Notice>
      <Back href="/setup" text="Back to the checks" />
    </>}
  </Frame>
}

async function Administrator({ skipped }: { skipped: boolean }) {
  const person = await currentPerson().catch(() => null)
  const email = !!config().smtp
  const back = skipped ? '/setup?email=skip' : '/setup' // a skipped email step must not come back after signing in
  if (!email && !skipped) {
    return <Frame at={5}>
      <Heading n={5} title="email" />
      <p>Akrogon sends each person a code by email to sign them in. For that it needs a mail account of the lodge. Akrogon sends a test message before it keeps anything.</p>
      <How title="How to find the mail settings in cPanel" open>
        <ol>
          <li>Open <strong>Email Accounts</strong>. Make an account if there is none, for example <code>akrogon@your-lodge.org</code>.</li>
          <li>Click <strong>Connect Devices</strong> next to it, and find <strong>Mail Client Manual Settings</strong>.</li>
          <li>Copy the <strong>Outgoing Server</strong> and its <strong>port</strong> from the <strong>Secure SSL/TLS Settings</strong>. The user name is the full email address of the account.</li>
        </ol>
      </How>
      <EmailForm action={saveEmailStep} />
      <p><a href="/setup?email=skip">Skip this for now</a>. You can still sign in with the recovery file. Akrogon will keep reminding you that email is not set up.</p>
    </Frame>
  }
  return <Frame at={6}>
    <Heading n={6} title="the Administrator" />
    <p>The Administrator is the person who looks after Akrogon itself: its backups, updates and settings. In Akrogon this is an office, so it can be handed over to someone else later.</p>
    {person ? <>
      <p>You are signed in as <strong>{person.email}</strong>.</p>
      <p>Nobody holds this office yet. Make this address the Administrator only if it is yours. It is recorded in the history, and setup closes for good when you do. You must have signed in within the last 15 minutes.</p>
      <AdministratorForm email={person.email} next="/setup" />
    </> : <>
      <p>First sign in with your email address. Signing in proves that the address is yours.</p>
      {email ? <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} /> : <Notice tone="bad" label="Problem:" role="alert">Email is not set up, so no code can be emailed. Use the recovery file below.</Notice>}
      <RecoveryFile next={back} open={!email} />
    </>}
    {skipped && <Back href="/setup" text="Back to the email step" />}
  </Frame>
}

// The end. Nothing else is on this screen but what happened and what to do next, so it cannot be mistaken for a step.
async function Finished() {
  const todo = todoFrom(!!(await getSettings().then((s) => s.updatedAt, () => null)), await lastTick())
  return <Frame all>
    <Heading title="Setup is finished" />
    <Notice tone="ok" label="Done:" role="status">Akrogon is set up, and you are its Administrator. Nobody can open the setup again.</Notice>
    <h2>What comes next</h2>
    {finished(todo) ? <p>Nothing else is left to set up.</p> : <Remaining todo={todo} base="/settings" />}
    <div className="acts"><LinkButton href="/home">Go to Home</LinkButton><a href="/settings">Open the settings</a></div>
  </Frame>
}

export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const now = await stage()
  if (!isOpen(now)) {
    if (now === 'closed') {
      removeSetupCode() // setup is over for good, so the code has no use
      // Somebody who has just become the Administrator and loads this page again (without JavaScript) is not met with a bare 404.
      if (await personMay('settings.view').catch(() => false)) return <Finished />
    }
    notFound() // closed for good, or in doubt: the page is not there
  }
  ensureSetupCode()
  if (!(await setupCookieValid())) return <CodeScreen />
  const h = await headers()
  const params = await searchParams
  if (now === 'config') {
    const address = ownAddress(h.get('host'), h.get('x-forwarded-host'), behindProxy(h))
    if (params.step === 'database' && address && params.address === address) {
      return <Frame at={3}>
        <Heading n={3} title="the database" />
        <p>Web address: <strong>{address}</strong></p>
        <p>Akrogon keeps the lodge&rsquo;s records in a database that is its own: do not use a database that another program uses. It tries the database before it saves anything.</p>
        <How title="How to make one in cPanel" open>
          <ol>
            <li>Open <strong>MySQL Databases</strong>. Under <strong>Create New Database</strong>, type a name and press <strong>Create Database</strong>.</li>
            <li>Under <strong>MySQL Users</strong>, <strong>Add New User</strong>: type a user name and a strong password, and press <strong>Create User</strong>.</li>
            <li>Under <strong>Add User To Database</strong>, choose the user and the database, press <strong>Add</strong>, tick <strong>ALL PRIVILEGES</strong> and press <strong>Make Changes</strong>.</li>
          </ol>
          <p>cPanel puts your account name and an underscore in front of both names (for example <code>account_lodge</code>). Type the <strong>full</strong> names, as cPanel lists them.</p>
        </How>
        <DatabaseForm action={saveDatabaseStep} address={address} />
        <Back href="/setup?step=address" text="Back to the web address" />
      </Frame>
    }
    if (params.step === 'address' || params.step === 'database') return <Address address={address} />
    return <Checks proto={h.get('x-forwarded-proto')} host={h.get('host')} />
  }
  if (now === 'tables') {
    return <Frame at={4}>
      <Heading n={4} title="make the tables" />
      <p>The database is saved and is empty. Akrogon now makes the tables it keeps the lodge&rsquo;s records in. This takes up to a minute. Do not close this page.</p>
      <SetupForm action={createTablesStep} label="Make the tables" working="Making the tables. This takes up to a minute…" />
    </Frame>
  }
  return <Administrator skipped={params.email === 'skip'} />
}
