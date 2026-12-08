import { notFound } from 'next/navigation'
import { setupCookieValid } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/service'
import { ensureSetupCode } from '../../platform/setup'
import { enterSetupCode } from './actions'
import { SetupForm } from './forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Set up Akrogon' }

export default async function Setup() {
  const now = await stage()
  if (!isOpen(now)) notFound() // closed for good, or in doubt: the page is not there
  ensureSetupCode()
  if (!(await setupCookieValid())) {
    return <main>
      <h1>Set up Akrogon</h1>
      <p>This is a new Akrogon. To show that you look after this website, Akrogon has made a <strong>setup code</strong> for you. It is in a file on your hosting account. It is not shown on this page.</p>
      <ol>
        <li>In cPanel, open <strong>File Manager</strong>.</li>
        <li>Open the folder that holds this website, then the folder <code>shared</code>.</li>
        <li>Open the file <code>setup-code.txt</code>. Copy the line of letters and numbers in it.</li>
        <li>Paste it below.</li>
      </ol>
      <p>If you run Akrogon with Docker, the command is in the Docker guide.</p>
      <SetupForm action={enterSetupCode} label="Continue">
        <p><label>Setup code <input name="code" autoComplete="off" spellCheck={false} maxLength={80} required /></label></p>
      </SetupForm>
    </main>
  }
  return <main><h1>Set up Akrogon</h1><p>The setup code was accepted.</p></main>
}
