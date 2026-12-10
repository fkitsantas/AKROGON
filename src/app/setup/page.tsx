// The setup wizard (docs/deployment-strategy.md, "Installation"): the one page of a new installation, by stage from modules/setup/stage.ts: the code,
// the checks, the web address, the database, preparing the tables, and the first Administrator. Each form posts to setup/actions.ts. Once the
// Administrator exists the page is closed for good (platform/setup.ts) and only the Finished screen is shown, to that person.
import { Solo } from '../_ui/Solo'
import { emailIsSetUp } from '../../platform/readiness'
import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { CHALLENGE_COOKIE, FRESH_MS, currentPerson } from '../../modules/auth/session'
import { personMayAnywhere } from '../../modules/offices/guard'
import { setupCookieValid } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/stage'
import { behindProxy, ensureSetupCode, ownAddress, removeSetupCode, systemChecks } from '../../platform/setup'
import { getSettings } from '../../modules/lodge/service'
import { openBodies } from '../../modules/offices/bodies'
import type { Body } from '../../modules/offices/permissions'
import { AdministratorForm } from '../sign-in/forms'
import { SignInSteps } from '../sign-in/steps'
import { RecoveryFile } from '../sign-in/recovery-file'
import { createTablesStep, enterSetupCode, saveBodiesStep, saveDatabaseStep, saveEmailStep } from './actions'
import { LinkButton, Notice, Row } from '../_ui/parts'
import { lastTick } from '../(members)/settings/cron'
import { Remaining, finished, todoFrom } from '../(members)/settings/remaining'
import { BodiesForm, CodeForm, DatabaseForm, EmailForm, SetupForm } from './forms'
import { Frame, How } from './frame'

export const dynamic = 'force-dynamic'
const STEPS = 7 // the number in "Step 3 of 7"; the names are in frame.tsx

// Each screen has its own title (the tab, and what a screen reader says first). The h1 is the task; "Step n of 7" is a small line above it.
const Heading = ({ n, title }: { n?: number; title: string }) => <>
  <title>{`${n ? `Step ${n} of ${STEPS}: ${title}` : title} - Set up Akrogon`}</title>
  {n && <p className="se-step">Step {n} of {STEPS}</p>}
  <h1>{title}</h1>
</>
const Back = ({ href, text }: { href: string; text: string }) => <div className="acts"><a href={href}>{text}</a></div>

/** Asks for the setup code from shared/setup-code.txt, which proves that the person looks after the website. Permission: none; the code is the proof. */
function CodeScreen() {
  return <Frame>
    <Heading title="Enter the setup code" />
    <p>It proves that you look after this website. Akrogon put it in a file on your hosting account, and it is not shown on this page.</p>
    <CodeForm action={enterSetupCode} />
    <How title="Where do I find the code?">
      <ol>
        <li>In cPanel, open <strong>File Manager</strong>.</li>
        <li>Open the folder that Akrogon was uploaded to. It is the folder that contains a folder called <code>shared</code>. Open <code>shared</code>.</li>
        <li>Right-click the file <code>setup-code.txt</code> and choose <strong>View</strong> (or double-click it). Copy the line of letters and numbers in it.</li>
        <li>Paste it into the box above.</li>
      </ol>
    </How>
    <How title="I use Docker">
      <p>The command that shows the code is in the Docker guide.</p>
    </How>
  </Frame>
}

/** Step 1: the system checks (Node, folders, HTTPS, disk). Nothing is sent to anyone; the failures say what to fix. */
function Checks({ proto, host }: { proto: string | null; host: string | null }) {
  const checks = [...systemChecks(proto, host)].sort((a, b) => Number(a.ok) - Number(b.ok)) // what needs attention comes first
  const problems = checks.filter((c) => !c.ok).length
  return <Frame at={1}>
    <Heading n={1} title="Check this website" />
    <p>Akrogon looked at the place it is running in. Nothing was sent to anyone.</p>
    <div className="sheet"><ul className="rows">
      {checks.map((c) => <Row key={c.name} name={c.name} detail={c.ok ? c.text : c.fix} state={<><span aria-hidden="true">{c.ok ? '\u2713' : '!'} </span>{c.ok ? 'OK' : 'Needs attention'}</>} tone={c.ok ? 'ok' : 'warn'} />)}
    </ul></div>
    <p className="quiet">The database is checked in step 3, when you give it.</p>
    {problems > 0 && <p>{problems === 1 ? 'One check needs' : `${problems} checks need`} attention. Fix {problems === 1 ? 'it' : 'them'} if you can, then check again. You can also carry on: nothing is lost.</p>}
    <div className="acts">
      {problems > 0
        ? <><LinkButton href="/setup">Check again</LinkButton><LinkButton plain href="/setup?step=address">Continue anyway</LinkButton></>
        : <LinkButton href="/setup?step=address">Next: the web address</LinkButton>}
    </div>
  </Frame>
}

/** Step 2: the web address this page was opened at, which the lodge confirms. Refused when the address cannot be known for sure (see ownAddress). */
function Address({ address }: { address: string | null }) {
  return <Frame at={2}>
    <Heading n={2} title="The web address" />
    {address ? <>
      <p>Akrogon answers only to the web address it is set up for. This page was opened at:</p>
      <p className="address se-address"><strong>{address}</strong></p>
      <p>Is this the address of your lodge&rsquo;s website?</p>
      <form method="get" action="/setup">
        <input type="hidden" name="step" value="database" />
        <input type="hidden" name="address" value={address} />
        <div className="acts"><button>Yes, that is the address</button></div>
      </form>
      <How title="No, it is not">
        <p>Open this page again using the address of your website, for example <code>https://www.your-lodge.org/setup</code>. Akrogon cannot be set up under another address.</p>
      </How>
      <Back href="/setup" text="Back to the checks" />
    </> : <>
      <Notice tone="bad" label="Problem:" role="alert">Akrogon cannot be sure of the address of your website from this page. Open this page again using your website&rsquo;s address, for example https://www.your-lodge.org/setup. If it stays like this, write to support@akrogon.org.</Notice>
      <How title="Why does this happen?">
        <p>The hosting passes on a different address, or one that only names the computer itself (such as localhost, a number or a port). Akrogon will not guess, because it answers only to the address it was set up for.</p>
      </How>
      <Back href="/setup" text="Back to the checks" />
    </>}
  </Frame>
}

/**
 * Step 5 and 6: the email step (skippable) and then the first Administrator. Making the Administrator needs a sign-in from the last 15 minutes
 * (AdministratorForm); the email step can be skipped, and the skip is remembered by the back link.
 */
async function Administrator({ skipped }: { skipped: boolean }) {
  const person = await currentPerson().catch(() => null)
  const left = person?.codeAt ? Math.ceil((person.codeAt.getTime() + FRESH_MS - Date.now()) / 60_000) : 0 // how long the sign-in may still make the Administrator
  const email = emailIsSetUp()
  const back = skipped ? '/setup?email=skip' : '/setup' // a skipped email step must not come back after signing in
  if (!email && !skipped) {
    return <Frame at={6}>
      <Heading n={6} title="Email for sign-in codes" />
      <p>Akrogon emails each person a code to sign them in. It needs a mail account of the lodge. Akrogon sends a test email before it keeps anything.</p>
      <EmailForm action={saveEmailStep} />
      <How title="How to find these in cPanel">
        <ol>
          <li>Open <strong>Email Accounts</strong>. Make an account if there is none, for example <code>akrogon@your-lodge.org</code>.</li>
          <li>Click <strong>Connect Devices</strong> next to it, and find <strong>Mail Client Manual Settings</strong>.</li>
          <li>Copy the <strong>Outgoing Server</strong> and its <strong>port</strong> from the <strong>Secure SSL/TLS Settings</strong>. The user name is the full email address of the account.</li>
        </ol>
      </How>
      <div className="se-skip">
        <p>No mail account yet? You can skip this. Until email is set up, someone who looks after the hosting account signs in with the recovery file, and Akrogon keeps reminding you that email is not set up. Adding it later is done on the hosting account, not in Settings.</p>
        <div className="acts"><LinkButton plain href="/setup?email=skip">Skip for now</LinkButton></div>
      </div>
    </Frame>
  }
  return <Frame at={7}>
    <Heading n={7} title={person ? `Make ${person.email} the Administrator` : 'The Administrator'} />
    <p>The Administrator is the person who looks after Akrogon itself: its backups, updates and settings.</p>
    {person ? <>
      <p>You are signed in as <strong>{person.email}</strong>. Make this address the Administrator only if it is yours.</p>
      <ul className="se-points">
        <li>It is an office, so it can be handed to someone else later.</li>
        <li>This is recorded in the history.</li>
        <li>Setup closes for good when you do.</li>
      </ul>
      <p className="quiet">{left > 0 ? `Your sign-in is valid for this for ${left} more minute${left === 1 ? '' : 's'}.` : 'Your sign-in is too old for this. Sign in again below, then press the button.'}</p>
      <AdministratorForm email={person.email} next="/setup" />
    </> : <>
      <p>First sign in with your email address. Signing in proves that the address is yours.</p>
      {email ? <SignInSteps next={back} hasChallenge={Boolean((await cookies()).get(CHALLENGE_COOKIE)?.value)} /> : <Notice tone="bad" label="Problem:" role="alert">Email is not set up, so no code can be emailed. Use the recovery file below.</Notice>}
      <RecoveryFile next={back} open={!email} />
    </>}
    {skipped && <Back href="/setup" text="Back to the email step" />}
  </Frame>
}

// The end. It says that setup is finished, says what to do first, and lists what is left as things to do, so it cannot be mistaken for another step.
/** The end screen, shown once setup is closed for good, to the Administrator only. Says what is still to do, as a list. */
async function Finished() {
  // Details are saved when every open body has its jurisdiction (setup writes the rows, with it empty).
  const bodies = await openBodies().catch(() => [] as Body[])
  const [saved, last] = await Promise.all([Promise.all(bodies.map((body) => getSettings(body).then((s) => s.values.jurisdiction !== ''))).then((all) => all.length > 0 && all.every(Boolean), () => false), lastTick()])
  const todo = todoFrom(saved, last, bodies.join(' and ') || 'lodge')
  const first = !todo.details ? `Fill in the details of the ${todo.what}.` : !todo.scheduled ? 'Set up the scheduled work.' : !todo.email ? 'Ask whoever looks after the hosting account to add email.' : null
  return <Solo title="Setup is finished" narrow>
    <h1>Setup is finished</h1>
    <p>Akrogon is set up and you are its Administrator. Nobody can open the setup again.</p>
    {finished(todo)
      ? <p>Everything is in place. Go to Home to start.</p>
      : <><p>{first && <><strong>Do this first:</strong> {first} </>}The rest can wait: each thing below has a button that takes you to it.</p><Remaining todo={todo} /></>}
    <div className="acts"><LinkButton href="/home">Go to Home</LinkButton><a href="/settings">Open the settings</a></div>
  </Solo>
}

/**
 * The setup page (`/setup`). Permission: none for the code screen; the later steps need the setup cookie from the code, and the Administrator step
 * needs a sign-in. Returns 404 (notFound) when setup is closed or in doubt, so a stranger cannot tell it apart from a missing page.
 */
export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const now = await stage()
  if (!isOpen(now)) {
    if (now === 'closed') {
      removeSetupCode() // setup is over for good, so the code has no use
      // Somebody who has just become the Administrator and loads this page again (without JavaScript) is not met with a bare 404.
      if (await personMayAnywhere('settings.view').catch(() => false)) return <Finished />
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
        <Heading n={3} title="The database" />
        <p>Web address: <strong>{address}</strong></p>
        <p>Akrogon keeps the lodge&rsquo;s records in a database that is its own: do not use a database that another program uses. It tries the database before it saves anything.</p>
        <How title="How to make one in cPanel">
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
      <Heading n={4} title="Prepare the database" />
      <p>The database is saved. Akrogon now prepares it to hold the lodge&rsquo;s records. This takes up to a minute. Please keep this page open.</p>
      <SetupForm action={createTablesStep} label="Prepare the database" working="Preparing the database. This takes up to a minute…" />
    </Frame>
  }
  if (now === 'bodies') {
    return <Frame at={5}>
      <Heading n={5} title="What this installation runs" />
      <p>What does this installation run? A lodge, a chapter, or a lodge and its chapter.</p>
      <BodiesForm action={saveBodiesStep} />
    </Frame>
  }
  return <Administrator skipped={params.email === 'skip'} />
}
