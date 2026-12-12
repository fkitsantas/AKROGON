// The words of the mailbox screens. No imports: they load anywhere. A code of the mailbox service that is not here is a real failure and gets the generic answer.
export const MAILBOX_MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Only an office that may connect mailboxes can, and you may have been signed out.',
  NOT_FOUND: 'That office or mailbox cannot be found.',
  BAD_INPUT: 'Please check what you entered. The address must be a full email address; the servers must be names such as mail.example.org (not a web address, not this computer or a private network); the receiving port is 993 and the sending port 465 or 587; the user name and password are needed. A person given the leave to use their own mail client must hold this office.',
  ARCHIVED: 'This office is archived, so this cannot be done for it.',
  EXISTS: 'This office already has a mailbox with that address.',
  TOO_MANY: 'An office may have at most 5 mailboxes.',
  UNCHANGED: 'Nothing was different, so nothing was changed.',
  OTHER_BODY: 'A mailbox can be shared only with an office of the same body. The lodge and the chapter are separate.',
  SIGN_IN_AGAIN: 'For safety, sharing a mailbox needs a sign-in from the last 15 minutes, and yours is older. Nothing was changed. Sign in again with a new code, and come back to this page.',
  WAIT: 'This mailbox was tested a moment ago. Please wait half a minute before testing it again.',
  ALREADY_SHOWN: 'The login has already been shown.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the page as it is now and try again.',
}
// What Test connection says. Fixed sentences: the server's own words are never shown (they can hold names and banners).
export const TEST_WORDS: Record<string, string> = {
  ok: 'The sending login and the receiving login both work.',
  CONNECT_FAILED: 'Could not reach the server. Check the server name and the port, and that the host allows the connection.',
  TLS_FAILED: 'The secure connection failed or its certificate was not accepted. Check the port (465 or 587 for sending, 993 for receiving) and the server name: it must be the name on the host’s certificate.',
  LOGIN_FAILED: 'The server refused the user name or the password. Check them, and replace the saved password if it has changed.',
  HOST_PRIVATE: 'That server name points at this computer or a private network, which is not allowed.',
  UNREADABLE: 'The saved password cannot be read, probably because the website’s keys have changed. Enter the password again.',
  FAILED: 'The test failed for a reason that cannot be said. Nothing was sent or read.',
}
