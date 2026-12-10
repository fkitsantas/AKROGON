// The kinds of change the history can be narrowed to: a fixed list of action prefixes, so no word typed on the page ever becomes part of a query.
export const KINDS = {
  settings: { label: 'Settings', prefixes: ['lodge.settings.', 'lodge.shared.', 'lodge.look.', 'setup.', 'body.'] },
  offices: { label: 'Offices and handovers', prefixes: ['office.', 'transfer.', 'handover.', 'installation.'] },
  members: { label: 'Members', prefixes: ['member.'] },
  minutes: { label: 'Minutes', prefixes: ['minutes.'] },
  clearance: { label: 'Clearance certificates', prefixes: ['clearance.'] },
  mailbox: { label: 'Mailboxes', prefixes: ['mailbox.'] },
  files: { label: 'Files', prefixes: ['file.'] },
  tasks: { label: 'Tasks', prefixes: ['task.'] },
  backups: { label: 'Backups and updates', prefixes: ['backup.', 'update.', 'database.'] },
  signin: { label: 'Sign-in and sessions', prefixes: ['auth.'] },
} as const
/**
 * One of the keys of KINDS.
 */
export type Kind = keyof typeof KINDS
/**
 * True for a key of KINDS; the only way a filter value from the page reaches a query.
 */
export const isKind = (value: unknown): value is Kind => typeof value === 'string' && Object.hasOwn(KINDS, value)
