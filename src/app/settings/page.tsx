import { currencies, dateFormats, languages, timezones } from '../../modules/lodge/schemas'
import { getSettings } from '../../modules/lodge/service'
import { Members } from '../_ui/Members'
import { PageHeading, SignedOut } from '../_ui/parts'
import { Cron, lastTick } from './cron'
import { Remaining, todoFrom } from './remaining'
import { SettingsForm } from './settings-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Lodge settings'
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

export default async function Settings() {
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const settings = await getSettings().catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!settings) return <Members title={TITLE} current="/settings"><PageHeading title={TITLE} /><SignedOut /></Members>
  const last = await lastTick()
  return <Members title={TITLE} current="/settings">
    <PageHeading title={TITLE} lead={<>{settings.updatedAt ? `Last saved ${time(settings.updatedAt)}.` : 'Nothing has been saved yet.'} Every change is recorded in the <a href="/audit">history</a>.</>} />
    <Remaining todo={todoFrom(settings.updatedAt !== null, last)} />
    <section className="sheet" id="lodge" aria-labelledby="lodge-h">
      <h2 id="lodge-h">The lodge&rsquo;s details</h2>
      <SettingsForm initial={{ values: settings.values, version: settings.version }} lists={{ currencies, timezones, dateFormats: [...dateFormats], languages: [...languages] }} />
    </section>
    <Cron last={last} />
  </Members>
}
