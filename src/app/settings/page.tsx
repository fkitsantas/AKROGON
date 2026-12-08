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
    <SettingsForm initial={{ values: settings.values, version: settings.version }} lists={{ currencies, timezones, dateFormats: [...dateFormats], languages: [...languages] }} />
    <p><a href="/pilot">Pilot</a> · <a href="/backups">Backups</a> · <a href="/audit">History</a></p>
  </main>
}
