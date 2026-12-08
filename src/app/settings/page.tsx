import { config } from '../../platform/config'
import { currencies, dateFormats, languages, timezones } from '../../modules/lodge/schemas'
import { getSettings } from '../../modules/lodge/service'
import { SettingsForm } from './settings-form'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Lodge settings' }
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

export default async function Settings() {
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const settings = await getSettings().catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!settings) return <main><h1>Lodge settings</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></main>
  return <main>
    <h1>Lodge settings</h1>
    <p>{settings.updatedAt ? `Last saved ${time(settings.updatedAt)}.` : 'Nothing has been saved yet.'} Every change is recorded in the <a href="/audit">history</a>.</p>
    <section aria-labelledby="remaining">
      <h2 id="remaining">Finish setting up</h2>
      <ol>
        <li>The lodge&rsquo;s details: fill in the form below.</li>
        <li>{config().smtp ? 'Email is set up.' : <strong>Email is not set up, so sign-in codes cannot be emailed. Until it is, a person who looks after the hosting account can sign in with the recovery file.</strong>}</li>
        <li>Scheduled work: Akrogon needs a cron job that calls it every 15 minutes. The screen that shows the exact line and confirms the first call is not built yet. Until it is, follow &ldquo;Scheduled work&rdquo; in <code>docs/deployment-strategy.md</code>.</li>
      </ol>
    </section>
    <SettingsForm initial={{ values: settings.values, version: settings.version }} lists={{ currencies, timezones, dateFormats: [...dateFormats], languages: [...languages] }} />
    <p><a href="/pilot">Pilot</a> · <a href="/backups">Backups</a> · <a href="/audit">History</a></p>
  </main>
}
