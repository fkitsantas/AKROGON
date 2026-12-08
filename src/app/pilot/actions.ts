'use server'
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
// oxlint-disable-next-line no-restricted-imports -- deliberate probe: proves the launcher stops the redirect cookie leaving the process
import { redirect } from 'next/navigation'
import { config } from '../../platform/config'
import { applyNow } from '../../modules/updates/service'
import { requirePilot } from '../../modules/offices/guard'
import { COOKIE, newCookie, same, SESSION_SECONDS } from '../../modules/pilot/access'
import { record, restart, sendTestEmail } from '../../modules/pilot/service'

export async function signIn(form: FormData) {
  if (!same(String(form.get('secret') ?? ''), config().pilotSecret)) return
  ;(await cookies()).set(COOKIE, newCookie(), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: SESSION_SECONDS })
}
export async function applyMigrations() {
  await record('migrate', { applied: await applyNow() })
  refresh()
}
export async function writeRow() {
  await requirePilot()
  await record('write', { text: 'Ακρογωνιαίος λίθος' })
  refresh()
}
export async function sendEmail() {
  await requirePilot()
  await record('email', await sendTestEmail().catch((error) => ({ failed: error.code ?? 'unknown error' })))
  refresh()
}
export async function restartApp() {
  await requirePilot()
  await record('restart-requested')
  restart()
}
// Product code must never do this. It is here to prove the launcher stops the cookie leaving the process.
export async function redirectProbe() {
  await requirePilot()
  redirect('/pilot?redirected=1')
}
