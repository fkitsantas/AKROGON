import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { setupCookieValid } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/stage'
import { ensureSetupCode, ownAddress, systemChecks } from '../../platform/setup'
import { createTablesStep, enterSetupCode, saveDatabaseStep } from './actions'
import { DatabaseForm, SetupForm } from './forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Set up Akrogon' }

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
    <h1>Set up Akrogon</h1>
    <h2>Step 1 of 5: check this website</h2>
    <p>Akrogon looked at the place it is running in. Nothing was sent to anyone.</p>
    <ul>
      {checks.map((c) => <li key={c.name}><strong>{c.name}: {c.ok ? 'passed' : 'needs attention'}.</strong> {c.ok ? c.text : c.fix}</li>)}
    </ul>
    {checks.some((c) => !c.ok) && <p>You can carry on, but fix what needs attention first if you can. Reload this page after each fix.</p>}
    <p><a href="/setup?step=address">Next: the web address</a></p>
  </main>
}

function Address({ address }: { address: string | null }) {
  return <main>
    <h1>Set up Akrogon</h1>
    <h2>Step 2 of 5: the web address</h2>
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

export default async function Setup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const now = await stage()
  if (!isOpen(now)) notFound() // closed for good, or in doubt: the page is not there
  ensureSetupCode()
  if (!(await setupCookieValid())) return <CodeScreen />
  const h = await headers()
  const params = await searchParams
  if (now === 'config') {
    const address = ownAddress(h.get('host'), h.get('x-forwarded-host'))
    if (params.step === 'database' && address && params.address === address) {
      return <main>
        <h1>Set up Akrogon</h1>
        <h2>Step 3 of 5: the database</h2>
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
      <h1>Set up Akrogon</h1>
      <h2>Step 4 of 5: make the tables</h2>
      <p>The database is saved and is empty. Akrogon now makes the tables it keeps the lodge&rsquo;s records in. This takes up to a minute. Do not close this page.</p>
      <SetupForm action={createTablesStep} label="Make the tables" busyLabel="Making the tables…" />
    </main>
  }
  return <main><h1>Set up Akrogon</h1><p>The tables are made. The remaining steps are coming.</p></main>
}
