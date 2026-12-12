'use server'
import { answering, type Answer } from '../../../_ui/answer'
import { connectMailbox, removeMailbox, replaceMailboxPassword, setMailboxPaused, testMailbox } from '../../../../modules/mailbox/service'
import { endGrant, grantMailbox } from '../../../../modules/mailbox/grants'
import { allowAnotherView, grantClientAccess, withdrawClientAccess } from '../../../../modules/mailbox/client-grants'
import { MAILBOX_MESSAGES, TEST_WORDS } from './mailbox-words'

// The mailboxes of one office. Each action only passes the form on: the service checks mailbox.connect in the office's body itself. No redirect(), and nothing is closed over:
// the answer never holds the password, the address or a server's words.
const run = (work: () => Promise<Answer>) => answering('Mailboxes', MAILBOX_MESSAGES, work)

export async function connectMailboxAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => ({ ok: 'The mailbox is connected. Use Test connection to check the login.', id: (await connectMailbox(form.get('office'), Object.fromEntries(form))).id }))
}
// Saves a new password for the mailbox; it is sealed and never shown again.
export async function replacePasswordAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await replaceMailboxPassword(form.get('mailbox'), Object.fromEntries(form)); return { ok: 'The new password is saved. It is not shown again.' } })
}
// Pauses or resumes sending and fetching for the mailbox.
export async function pauseMailboxAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await setMailboxPaused(form.get('mailbox'), form.get('pause') === 'yes'); return { ok: form.get('pause') === 'yes' ? 'The mailbox is paused.' : 'The mailbox is active again.' } })
}
// Removes the connection and its saved password.
export async function removeMailboxAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await removeMailbox(form.get('mailbox')); return { ok: 'The connection is removed, with its saved password.' } })
}
// Tries the login to the mail servers and reports each with a fixed word, never the server's own.
export async function testMailboxAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => {
    const { smtp, imap } = await testMailbox(form.get('mailbox'))
    const word = (code: string) => TEST_WORDS[code] ?? TEST_WORDS.FAILED!
    if (smtp === 'ok' && imap === 'ok') return { ok: TEST_WORDS.ok }
    return { error: [smtp !== 'ok' && `Sending: ${word(smtp)}`, imap !== 'ok' && `Receiving: ${word(imap)}`].filter(Boolean).join(' ') }
  })
}

// Sharing: the service checks that the person manages this mailbox, has signed in within 15 minutes, and that the office is of the same body.
export async function grantMailboxAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await grantMailbox(form.get('mailbox'), Object.fromEntries(form)); return { ok: 'Saved. The office now has that level in the mailbox.' } })
}
// Ends the level another office was given in the mailbox.
export async function endGrantAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await endGrant(form.get('mailbox'), form.get('office')); return { ok: 'The office no longer has a level in the mailbox.' } })
}

// Own mail client: the Administrator lets one person who holds the office see the mailbox's login once, or takes the leave back. The service checks mailbox.connect and a recent sign-in.
export async function grantClientAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await grantClientAccess(form.get('mailbox'), Object.fromEntries(form)); return { ok: 'Saved. The person may now ask to see the login once, from the mailbox page. Nothing has been shown yet.' } })
}
export async function withdrawClientAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await withdrawClientAccess(form.get('mailbox'), form.get('user')); return { ok: 'Withdrawn. Change the mailbox password at the host and enter the new one here: a task has been added for the Administrator.' } })
}
export async function allowAnotherViewAction(_: Answer, form: FormData): Promise<Answer> {
  return run(async () => { await allowAnotherView(form.get('mailbox'), form.get('user')); return { ok: 'Done. The person may be shown the login once more.' } })
}
