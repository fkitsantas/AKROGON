// The words of the clearance screens. No imports: they load anywhere. A code of the clearance service that is not here is a real failure and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office may have changed, you may have been signed out, or this is your own record: another officer must do it. Ask the Secretary which office you need for this.',
  NOT_FOUND: 'This member or request cannot be found, or you may not see it.',
  BAD_INPUT: 'Please check what you entered. Choose a member and how he asked, or how the certificate was given. A reference is for posting only. A day must be a real day that is not in the future, and a debt can be discharged only if there was one.',
  DECEASED: 'A deceased member has no certificate.',
  EXISTS: 'This member already has a request that is open. Reload the page.',
  NOT_OPEN: 'This request is no longer open. Reload the page.',
  NOT_ISSUED: 'Only a certificate that has been made can be recorded as given. Reload the page.',
  NOT_STATED: 'The Treasurer must first say whether he is indebted. The certificate always says so, and it may never be refused because of it.',
  CHANGED: 'Something changed a moment ago, so nothing was done. Reload the page to see it as it is now, then try again.',
}
export const CHANNEL_WORDS: Record<string, string> = { in_person: 'In person', letter: 'By letter', email: 'By email' }
export const STATUS_WORDS: Record<string, string> = { open: 'Open', withdrawn: 'Withdrawn', issued: 'Certificate made' }
export const CAUSE_WORDS: Record<string, string> = { resigned: 'resigned', excluded: 'excluded', ceased: 'ceased to be a member', transferred_out: 'transferred out' }
export const DELIVERY_WORDS: Record<string, string> = { handed: 'Handed to him', posted: 'Posted' }
