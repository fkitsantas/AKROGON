// The words of the emails to an address the Master Elect typed. No imports: the handler fills them in, and a test reads them. Never a code, a token, a link that changes
// anything or the name of another person. The sign-in address is alone on its line, which the branded email draws as a button.

/** The four emails to an address the Master Elect typed. */
export type MailKind = 'welcome' | 'withdrawn' | 'moved' | 'cancelled'
/** What the words need. None of it is a code, a token or another person's name. */
export type MailFacts = { office: string; lodge: string | null; when: string; signIn: string; holder: boolean }
const of = (f: MailFacts) => (f.lodge ? `${f.office} of ${f.lodge}` : f.office)

/** The subject and body of an email, from the facts. Pure. */
export function mailWords(kind: MailKind, f: MailFacts): { subject: string; body: string } {
  switch (kind) {
    case 'welcome': return {
      subject: `You take over ${f.office} at the Installation`,
      body: `You are to take over the office of ${of(f)}${f.holder ? ' from its present holder' : ''} on ${f.when}, at the Installation.\n\nYou were asked in person, so no reply is needed. Nothing is granted before that day.\n\nOn that day, sign in with this email address and a code:\n\n${f.signIn}\n`,
    }
    case 'moved': return {
      subject: 'The Installation has moved',
      body: `The Installation at which you are to take over the office of ${of(f)} is now on ${f.when}. Nothing changes before then, and no reply is needed.\n`,
    }
    case 'withdrawn': return {
      subject: `You do not take over ${f.office}`,
      body: `The arrangement for the Installation has changed: you are not to take over the office of ${of(f)}. Nothing is granted to you, and nothing changes for you.\n\nIf you were told otherwise, ask the Master Elect.\n`,
    }
    case 'cancelled': return {
      subject: 'The Installation has been cancelled',
      body: `The Installation at which you were to take over the office of ${of(f)} has been cancelled. Nothing changes: you do not take over the office, and its present holder stays.\n`,
    }
  }
}
