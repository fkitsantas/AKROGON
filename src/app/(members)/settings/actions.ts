'use server'
// Server Actions of the Settings page. They stay thin: the services in modules/lodge, files and offices check the permission themselves, and a refusal is put into words here.
// The forms keep what was typed when a save is refused. No redirect().
import { refresh } from 'next/cache'
import { sendSettingsTestEmail } from '../../../modules/lodge/mail-test'
import { answering, type Answer } from '../../_ui/answer'
import { saveLook, saveSettings, saveShared } from '../../../modules/lodge/service'
import { validate, validateShared, type Errors, type SharedValues, type Values } from '../../../modules/lodge/schemas'
import { setFilesQuota } from '../../../modules/files/quota'
import { addBody, closeBody, reopenBody } from '../../../modules/lodge/bodies-admin'
import { isBody } from '../../../modules/offices/permissions'
import { SIGN_IN_AGAIN } from '../handovers/messages'

export type State = { values: Values; version: number; errors?: Errors; message?: string; saved?: boolean; current?: Values; signedOut?: boolean; at?: number }

// The body comes from the hidden box of the form; a value that is no body is the lodge, and the service checks who may change that body.
const bodyOf = (form: FormData) => (isBody(form.get('body')) ? (form.get('body') as 'lodge' | 'chapter') : 'lodge')
/** The settings form's save action (a useActionState reducer). Permission and refusals: saveSettings(); refuses FORBIDDEN as a sign-out notice. */
// `at` makes every answer a new one, so the form is drawn again even when the answer says the same as the last.
/** Saves the details of one body (name, number, jurisdiction, financial year). The service checks `settings.edit` for that body and the version; the answer is always new (`at`). */
export async function save(previous: State, form: FormData): Promise<State> {
  return { ...(await trySave(previous, form)), at: Date.now() }
}

async function trySave(previous: State, form: FormData): Promise<State> {
  // The service checks access itself.
  const version = Number(form.get('version'))
  const input = Object.fromEntries(form)
  try {
    const result = await saveSettings(bodyOf(form), input, Number.isInteger(version) && version >= 0 ? version : -1)
    if (result.status === 'invalid') {
      const n = Object.keys(result.errors).length
      return { values: result.values, version: previous.version, errors: result.errors, message: `Nothing was saved. ${n === 1 ? '1 box needs' : `${n} boxes need`} attention:` }
    }
    if (result.status === 'stale') return {
      values: result.values, version: result.current.version, current: result.current.values,
      message: 'Someone else changed these settings after you opened this page, so nothing was saved. What is saved now is shown below. Check your entries, then save again to replace it.',
    }
    refresh() // the notice of what is still to do, above the form, is drawn again
    return { values: result.values, version: result.version, saved: true, message: result.status === 'saved' ? 'The settings were saved.' : 'Nothing was different, so nothing was changed.' }
  } catch (error) {
    // A session that has ended is refused like a missing permission. The answer keeps what was typed (it never goes in an address, a cookie or the log),
    // so signing in again in another tab loses nothing.
    if ((error as Error).message === 'FORBIDDEN') return {
      values: validate(input, bodyOf(form)).values, version: previous.version, signedOut: true,
      message: 'Nothing was saved. You may have been signed out, or you may not be allowed to change this. What you typed is still here. Sign in again in a new tab, then come back here and press Save.',
    }
    console.error('Saving the settings failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { values: validate(input, bodyOf(form)).values, version: previous.version, message: 'The settings could not be saved. Nothing was changed. Please try again.' }
  }
}

// The choices of the whole installation: their own form, their own version.
export type SharedState = { values: SharedValues; version: number; errors?: Errors; message?: string; saved?: boolean; current?: SharedValues; at?: number }
/** Saves what the lodge and the chapter share (currency, date format, language, time zone, and for both bodies the name and how the colours meet). The service checks the permission. */
export async function saveSharedAction(previous: SharedState, form: FormData): Promise<SharedState> {
  const version = Number(form.get('version'))
  const input = Object.fromEntries(form)
  try {
    const result = await saveShared(bodyOf(form), input, Number.isInteger(version) && version >= 0 ? version : -1)
    if (result.status === 'invalid') return { values: result.values, version: previous.version, errors: result.errors, message: `Nothing was saved. ${Object.keys(result.errors).length === 1 ? '1 box needs' : `${Object.keys(result.errors).length} boxes need`} attention.`, at: Date.now() }
    if (result.status === 'stale') return { values: result.values, version: result.current.version, current: result.current.values, message: 'Someone else changed these settings after you opened this page, so nothing was saved. What is saved now is shown below. Check your entries, then save again to replace it.', at: Date.now() }
    refresh()
    return { values: result.values, version: result.version, saved: true, message: result.status === 'saved' ? 'The settings were saved.' : 'Nothing was different, so nothing was changed.', at: Date.now() }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return { values: validateShared(input).values, version: previous.version, message: 'Nothing was saved. You may have been signed out, or you may not be allowed to change this. Sign in again in a new tab, then come back here and press Save.', at: Date.now() }
    console.error('Saving the shared settings failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { values: validateShared(input).values, version: previous.version, message: 'The settings could not be saved. Nothing was changed. Please try again.', at: Date.now() }
  }
}
export type MailAnswer = { text?: string; ok?: boolean }
const WHY = {
  login: 'The mail server refused the user name or password it was given. Nothing was sent.',
  unreachable: 'Akrogon could not reach the mail server. Nothing was sent.',
  other: 'The mail server did not accept the message. Nothing was sent.',
}
// Sends the test message and says in plain words what happened. The answer never holds the mail server's own text.
/** Sends the one test email from Settings or the checks page. Permission: checked by sendSettingsTestEmail(); a refusal says the person may be signed out. */
export async function testEmail(): Promise<MailAnswer> {
  try {
    const result = await sendSettingsTestEmail() // checks the permission itself
    if (result.status === 'sent') return { ok: true, text: `A test email was sent to ${result.to} (it took ${result.seconds} second${result.seconds === 1 ? '' : 's'}). Open that mailbox now. If it has not arrived in a few minutes, look in the junk folder too.` }
    if (result.status === 'wait') return { text: `A test email was sent a moment ago. Wait ${result.seconds} second${result.seconds === 1 ? '' : 's'}, then send another.` }
    if (result.status === 'none') return { text: 'Email is not set up, so there is nothing to test. Until it is, a person who looks after the hosting account can sign in with the recovery file.' }
    return { text: `${WHY[result.why]} The mail details are kept in a private file on the hosting account, and whoever looks after it can correct them.` }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return { text: 'Nothing was sent. You may have been signed out, or you may not be allowed to do this. Sign in again, then try again.' }
    throw error
  }
}

// The look of the whole installation. The service checks the permission itself; a plain form post works without script.
/** Saves the installation's look. Permission and refusals: saveLook() (`settings.edit`). */
export async function lookAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Look', { FORBIDDEN: 'Nothing was changed. You may have been signed out, or you may not be allowed to change this.', CHANGED: 'Someone else saved the look at the same moment, so nothing was saved here. The page now shows what is saved. Choose again if you still want to change it.' }, async () => {
    const done = await saveLook(form.get('look'))
    return done === 'invalid' ? { error: 'Choose one of the two looks.' } : { ok: done === 'saved' ? 'The look was saved. Every page now uses it.' : 'That look is already in use.' }
  })
}

// Adding a chapter, closing it and bringing it back: only the Administrator, with a sign-in from the last 15 minutes. The service checks both. The page is drawn again from what is there.
const BODY_WORDS = {
  FORBIDDEN: 'Nothing was changed. Only the Administrator may do this, and you may have been signed out.',
  SIGN_IN_AGAIN,
  BAD_INPUT: 'Nothing was changed. Check the name and the number: both are needed, in plain letters.',
  ALREADY_OPEN: 'That body is already part of this installation.',
  CLOSED: 'That body was taken away before. Bring it back instead.',
  NOT_CLOSED: 'That body is not closed, so there is nothing to bring back.',
  NOT_OPEN: 'That body is not open.',
  LAST_BODY: 'The only body of this installation cannot be closed.',
  OPEN_HANDOVER: 'A handover or an Installation of that body is still open. Finish it or cancel it first, then close the body.',
  NO_SETTINGS: 'The details of that body are missing. Nothing was changed.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. The page now shows what is there.',
}
/** Adds the chapter (or the lodge). Administrator only, with a sign-in from the last 15 minutes: the service checks both. */
export async function addBodyAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Adding a body', BODY_WORDS, async () => {
    const body = bodyOf(form)
    await addBody(body, Object.fromEntries(form))
    return { ok: `The ${body} was added. It starts with no one in its offices: give them seats from the Offices page.` }
  })
}
/** Closes a body: ends its seats and archives its offices, keeping its history. */
export async function closeBodyAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Closing a body', BODY_WORDS, async () => {
    const body = bodyOf(form)
    await closeBody(body)
    return { ok: `The ${body} was closed.` }
  })
}
/** Brings a closed body back with its offices and no one in them. */
export async function reopenBodyAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Bringing a body back', BODY_WORDS, async () => {
    const body = bodyOf(form)
    await reopenBody(body)
    return { ok: `The ${body} is back, with its offices and no one in them. Give people their seats again from the Offices page.` }
  })
}

// The space for files, in GB: the Administrator only. The service checks that, and the 15-minute sign-in is not needed (it changes a limit, not who may do what).
export async function filesSpaceAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Space for files', { FORBIDDEN: 'Nothing was changed. Only the Administrator may do this, and you may have been signed out.', CHANGED: 'Someone else saved this at the same moment, so nothing was changed. The page now shows what is there.' }, async () => {
    const done = await setFilesQuota(form.get('gb'))
    return done === 'invalid' ? { error: 'Enter a whole number of GB, from 1 up.' } : { ok: done === 'saved' ? 'The space for files was saved.' : 'That is already the space for files.' }
  })
}
