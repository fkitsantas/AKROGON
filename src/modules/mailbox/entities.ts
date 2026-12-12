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

// Leave to use one mailbox in the person's own mail client (#192): the one case where the password is shown, once, after a confirmation (client-grants.ts). Given by the Administrator to one
// person for one mailbox. `active_marker` is 1 while it stands and NULL once it has ended, so a person has one live grant per mailbox and any amount of history. endedReason: withdrawn, left_office.
const MailboxClientGrantSchema = defineEntity({
  name: 'MailboxClientGrant',
  tableName: 'mailbox_client_grants',
  uniques: [{ name: 'mailbox_client_grants_live', properties: ['mailboxId', 'userId', 'activeMarker'] }],
  indexes: [{ properties: ['userId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    userId: p.uuid(),
    activeMarker: p.smallint().nullable(),
    grantedBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    revealedAt: p.datetime().length(3).nullable(), // set by the first reveal; later ones are refused until the Administrator allows one more (null again)
    endedAt: p.datetime().length(3).nullable(),
    endedReason: p.string().length(16).nullable(),
  },
})
export class MailboxClientGrant extends MailboxClientGrantSchema.class {}
MailboxClientGrantSchema.setClass(MailboxClientGrant)

// What sync keeps of a mailbox's mail (docs/research/plan-mailboxes.md, step 4). Plain uuid columns, indexes and no foreign keys; only store.ts and sync.ts read or write them.
// One row per server folder the mailbox follows. `uidValidity` is the server's number for the folder: if it changes the UIDs mean something else (sync.ts rebuilds).
// `lastUid` is the cursor: everything up to it has been looked at. `syncedAt` is the last finished run and `failures` the runs in a row that failed (backoff, and a banner).
const MailboxFolderSchema = defineEntity({
  name: 'MailboxFolder',
  tableName: 'mailbox_folders',
  uniques: [{ name: 'mailbox_folders_path', properties: ['mailboxId', 'path'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    path: p.string().length(255),
    uidValidity: p.bigint('number').nullable(),
    lastUid: p.bigint('number').default(0),
    syncedAt: p.datetime().length(3).nullable(),
    failures: p.integer().default(0),
  },
})
export class MailboxFolder extends MailboxFolderSchema.class {}
MailboxFolderSchema.setClass(MailboxFolder)

// A conversation. `visibility` private shows only to level 4 (store.ts: visibleThreads). `lastMessageAt` and `id` order the lists (keyset, no offset).
const MailboxThreadSchema = defineEntity({
  name: 'MailboxThread',
  tableName: 'mailbox_threads',
  indexes: [{ properties: ['mailboxId', 'lastMessageAt', 'id'] }],
  checks: [
    { name: 'mailbox_threads_visibility', expression: "visibility is not null and visibility in ('shared', 'private')" },
    { name: 'mailbox_threads_status', expression: "status is not null and status in ('open', 'waiting', 'done')" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    subject: p.string().length(255),
    lastMessageAt: p.datetime().length(3),
    messageCount: p.integer().default(0),
    visibility: p.string().length(7).default('shared'),
    status: p.string().length(7).default('open'),
  },
})
export class MailboxThread extends MailboxThreadSchema.class {}
MailboxThreadSchema.setClass(MailboxThread)

// One message: headers, flags and a sealed 160-character preview, never the body (it is fetched when opened and not saved). `uid` is null while a folder is being rebuilt after
// its UIDVALIDITY changed. `messageIdHash` (sha-256 of the Message-ID) is the identity that survives that, and what replies are matched on. `seq` grows per mailbox.
// `fromAddress`, `subject` and the addresses are plain because lists show them; the preview is sealed to "mailbox_messages:<id>:preview".
const MailboxMessageSchema = defineEntity({
  name: 'MailboxMessage',
  tableName: 'mailbox_messages',
  uniques: [
    { name: 'mailbox_messages_uid', properties: ['folderId', 'uid'] },
    { name: 'mailbox_messages_seq', properties: ['mailboxId', 'seq'] },
  ],
  indexes: [{ properties: ['mailboxId', 'messageIdHash'] }, { properties: ['threadId', 'sentAt'] }, { properties: ['mailboxId', 'sentAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    folderId: p.uuid(),
    threadId: p.uuid(),
    uid: p.bigint('number').nullable(),
    seq: p.bigint('number'),
    messageIdHash: p.string().length(64),
    inReplyToHash: p.string().length(64).nullable(),
    subject: p.string().length(255),
    fromAddress: p.string().length(254),
    fromName: p.string().length(255),
    toAddresses: p.text(), // plain addresses, comma separated, at most 20
    sentAt: p.datetime().length(3),
    seen: p.boolean(),
    flagged: p.boolean(),
    size: p.integer(),
    hasAttachments: p.boolean(),
    preview: p.text().nullable(), // sealed
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    // After the columns of the first migration, in the order the later migrations add them (the restore test compares the order).
    messageId: p.string().length(998).nullable(), // as the sender wrote it: a reply names it in In-Reply-To
    automatic: p.boolean().default(false), // Auto-Submitted, bulk or a bounce: not counted as a message to read before answering
    // A message a person deleted in Akrogon: hidden at once, and the row stays as the record that stops a later read of the server from bringing it back (same Message-ID hash).
    // `deleteState`: pending (the job `mailbox.delete` has not finished it on the server), done, or failed (given up: the screen says so).
    deletedAt: p.datetime().length(3).nullable(),
    deleteState: p.string().length(8).nullable(),
    deleteTries: p.smallint().default(0),
    deleteError: p.string().length(32).nullable(),
    deleteBy: p.uuid().nullable(),
  },
})
export class MailboxMessage extends MailboxMessageSchema.class {}
MailboxMessageSchema.setClass(MailboxMessage)

// A draft of an email from a mailbox (docs/research/plan-mailboxes.md, step 5). Everything the person wrote (addresses, subject, text, who it answers) is ONE sealed value
// ("mail_drafts:<id>:content"); the return note too ("mail_drafts:<id>:note"). `revision` grows with every save and every change is a conditional update naming it, so of two
// people saving at once one wins and the other is told CHANGED. `contentHash` is over that content and the mailbox: approval is of exactly it. `authorOfficeId` is the office the
// author acted for: a draft belongs to the office, not the person, so it stays after a handover.
const MailDraftSchema = defineEntity({
  name: 'MailDraft',
  tableName: 'mail_drafts',
  indexes: [{ properties: ['mailboxId', 'state'] }, { properties: ['mailboxId', 'authorOfficeId'] }],
  checks: [{ name: 'mail_drafts_state', expression: "state is not null and state in ('editing', 'submitted', 'returned', 'approved', 'held', 'sending', 'sent', 'uncertain', 'failed', 'withdrawn')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    threadId: p.uuid().nullable(),
    authorUserId: p.uuid(),
    authorOfficeId: p.uuid(),
    state: p.string().length(9).default('editing'),
    revision: p.integer().default(1),
    content: p.text(), // sealed
    contentHash: p.string().length(64),
    note: p.text().nullable(), // sealed
    approvedBy: p.uuid().nullable(),
    approvedRevision: p.integer().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
    // After the columns of the first migration, in the order the later migrations add them (the restore test compares the order).
    baseSeq: p.bigint('number').nullable(), // the newest message of the thread when the draft was started
    // The editing lease: one editor at a time. Taken by starting to edit, renewed by every save, free once `leaseUntil` has passed (the next person may then take over).
    editorUserId: p.uuid().nullable(),
    editorOfficeId: p.uuid().nullable(),
    leaseUntil: p.datetime().length(3).nullable(),
  },
})
export class MailDraft extends MailDraftSchema.class {}
MailDraftSchema.setClass(MailDraft)

// The one message that goes out for an approved draft. `messageId` and `sentDate` are fixed when it is approved, so sending it twice would be the same message to the receiver.
// `activeMarker` is 1 while it can still go out or its outcome is unknown (queued, held, sending, uncertain) and NULL after: one live outbox for a draft. Nothing is ever sent again
// by itself after `sending`.
const MailOutboxSchema = defineEntity({
  name: 'MailOutbox',
  tableName: 'mail_outbox',
  uniques: [{ name: 'mail_outbox_live', properties: ['draftId', 'activeMarker'] }],
  indexes: [{ properties: ['mailboxId', 'status'] }],
  checks: [{ name: 'mail_outbox_status', expression: "status is not null and status in ('queued', 'held', 'sending', 'sent', 'uncertain', 'failed', 'withdrawn')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    draftId: p.uuid(),
    mailboxId: p.uuid(),
    status: p.string().length(9).default('queued'),
    messageId: p.string().length(255),
    sentDate: p.datetime().length(3),
    notBefore: p.datetime().length(3),
    contentHash: p.string().length(64),
    approvedBy: p.uuid(),
    attempts: p.integer().default(0),
    claimToken: p.uuid().nullable(),
    activeMarker: p.smallint().nullable(),
    lastError: p.string().length(32).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
    // After the columns of the first migration, in the order the later migrations add them (the restore test compares the order).
    ackSeq: p.bigint('number').nullable(), // the newest message of the thread that the approver had seen: a newer one holds the mail
    copiedAt: p.datetime().length(3).nullable(), // the copy in the mailbox's Sent folder
    copyError: p.string().length(32).nullable(),
  },
})
export class MailOutbox extends MailOutboxSchema.class {}
MailOutboxSchema.setClass(MailOutbox)

// A copy of what a draft said at a moment that matters: when it was submitted, edited by someone other than its author, returned and approved (docs/research/mailbox-approval-design.md,
// section 2). The approver is shown the difference between what the author submitted and what is to be sent; the author sees the same afterwards. The content is sealed to its own
// row ("mail_draft_revisions:<id>:content"). Rows are only added.
const MailDraftRevisionSchema = defineEntity({
  name: 'MailDraftRevision',
  tableName: 'mail_draft_revisions',
  indexes: [{ properties: ['draftId', 'createdAt'] }],
  checks: [{ name: 'mail_draft_revisions_event', expression: "event is not null and event in ('submitted', 'edited', 'returned', 'approved')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    draftId: p.uuid(),
    revision: p.integer(),
    event: p.string().length(9),
    byUserId: p.uuid(),
    byOfficeId: p.uuid(),
    content: p.text(), // sealed
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MailDraftRevision extends MailDraftRevisionSchema.class {}
MailDraftRevisionSchema.setClass(MailDraftRevision)

// A file attached to a draft. The bytes are on disk in the file store (platform/filestore.ts, under the id of this row), never in the database, and they are in every backup like the
// files of the files module (platform/backup-files.ts reads this table too). The name and type are only in the sealed draft content, not here. The row goes when the file is
// taken off the draft or the mailbox is removed; the daily sweep then removes the bytes.
const MailAttachmentSchema = defineEntity({
  name: 'MailAttachment',
  tableName: 'mail_attachments',
  indexes: [{ properties: ['draftId'] }, { properties: ['mailboxId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    mailboxId: p.uuid(),
    draftId: p.uuid(),
    size: p.bigint('number'),
    sha256: p.string().length(64),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MailAttachment extends MailAttachmentSchema.class {}
MailAttachmentSchema.setClass(MailAttachment)
