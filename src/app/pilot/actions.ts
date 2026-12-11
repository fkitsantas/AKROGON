'use server'
// Server Actions of the host checks page (/pilot). Pilot code, kept until the step that replaces it. All but signIn need the pilot secret's cookie (requirePilot).
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
// oxlint-disable-next-line no-restricted-imports -- deliberate probe: proves the launcher stops the redirect cookie leaving the process
import { redirect } from 'next/navigation'
import { config } from '../../platform/config'
import { applyNow } from '../../modules/updates/service'
import { requirePilot } from '../../modules/offices/guard'
import { COOKIE, newCookie, same, SESSION_SECONDS } from '../../modules/pilot/access'
import { record, restart, sendTestEmail } from '../../modules/pilot/service'

/** Sets the pilot cookie when the secret matches (compared in constant time). It answers nothing either way. */
export async function signIn(form: FormData) {
  if (!same(String(form.get('secret') ?? ''), config().pilotSecret)) return
  ;(await cookies()).set(COOKIE, newCookie(), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: SESSION_SECONDS })
}
/** Applies the waiting database changes through the updates service, which checks its own permission, and records the result. */
export async function applyMigrations() {
  await record('migrate', { applied: await applyNow() })
  refresh()
}
// Pilot check: writes a row with Greek text, to prove the database keeps it intact.
export async function writeRow() {
  await requirePilot()
  await record('write', { text: 'Ακρογωνιαίος λίθος' })
  refresh()
}
// Pilot check: sends a test email and records the result.
export async function sendEmail() {
  await requirePilot()
  await record('email', await sendTestEmail().catch((error) => ({ failed: error.code ?? 'unknown error' })))
  refresh()
}
// Pilot check: records a restart request, which the host carries out.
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
