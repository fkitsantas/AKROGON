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
    lastTestedAt: p.datetime().length(3).nullable(), // Test connection: at most one in TEST_WAIT_MS, set by one conditional update
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class Mailbox extends MailboxSchema.class {}
MailboxSchema.setClass(Mailbox)

// What an office lets another office of the same body do with one mailbox (docs/research/mailbox-approval-design.md, section 1): level 1 read, 2 draft, 3 send. Level 4 (manage)
// stays with the owner office. `active_marker` is 1 while the grant stands and NULL once it has ended, so one office has one live grant per mailbox and any amount of history.
const MailboxGrantSchema = defineEntity({
  name: 'MailboxGrant',
  tableName: 'mailbox_grants',
  uniques: [{ name: 'mailbox_grants_live', properties: ['mailboxId', 'officeId', 'activeMarker'] }],
  indexes: [{ properties: ['officeId'] }],
  checks: [{ name: 'mailbox_grants_level', expression: 'level between 1 and 3' }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    officeId: p.uuid(),
    level: p.smallint(),
    activeMarker: p.smallint().nullable(),
    grantedBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    endedBy: p.uuid().nullable(),
    endedAt: p.datetime().length(3).nullable(),
  },
})
export class MailboxGrant extends MailboxGrantSchema.class {}
MailboxGrantSchema.setClass(MailboxGrant)
