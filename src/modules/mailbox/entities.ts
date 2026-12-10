import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// A mailbox of an office (docs/research/plan-mailboxes.md). Plain uuid columns with indexes and no foreign keys (docs/database-strategy.md); the services keep the links.
// `credential` is the sealed password (src/platform/seal.ts, bound to "mailboxes:<id>:credential"): it is never read into a screen, a log, a job or the history.
const MailboxSchema = defineEntity({
  name: 'Mailbox',
  tableName: 'mailboxes',
  uniques: [{ name: 'mailboxes_office_address', properties: ['officeId', 'address'] }],
  indexes: [{ properties: ['officeId'] }],
  checks: [
    { name: 'mailboxes_status', expression: "status is not null and status in ('active', 'paused')" },
    { name: 'mailboxes_auth', expression: "auth_type is not null and auth_type in ('password')" },
    { name: 'mailboxes_ports', expression: 'imap_port between 1 and 65535 and smtp_port between 1 and 65535' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    address: p.string().length(254),
    imapHost: p.string().length(253),
    imapPort: p.integer(),
    smtpHost: p.string().length(253),
    smtpPort: p.integer(),
    username: p.string().length(254),
    authType: p.string().length(10).default('password'),
    credential: p.text(),
    status: p.string().length(8).default('active'),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class Mailbox extends MailboxSchema.class {}
MailboxSchema.setClass(Mailbox)
