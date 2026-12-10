import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Plain uuid columns with indexes, and no database foreign keys: a restore has no load order for them (docs/database-strategy.md). The links are
// kept by the services. Every column added after Phase 1 has a database default, because the Administrator's rows already exist and no migration
// inserts or rewrites rows (a restore rebuilds the tables with the migrations and then loads the rows).

// The Administrator's id is fixed in code (permissions.ts). Its row is made by the first Administrator's action, the others by the offices page.
const OfficeSchema = defineEntity({
  name: 'Office',
  tableName: 'offices',
  // A name is unique within a body: the chapter has its own Treasurer. The Administrator's name is kept from the chapter by the service. The body of the Administrator
  // office is not read from this column (its id says it belongs to the whole installation: modules/offices/bodies.ts).
  // headMarker is 1 on the one office of its body that is the head (role master or first-principal) and not archived, and NULL on every other (the device of
  // office_assignments.activeMarker), so a body cannot have two heads. The services set it where they set the role and clear it when the office is archived.
  uniques: [{ name: 'offices_body_name_unique', properties: ['body', 'name'] }, { name: 'offices_head_unique', properties: ['body', 'role', 'headMarker'] }],
  checks: [
    { name: 'offices_seats', expression: 'seats is not null and seats >= 1' },
    { name: 'offices_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'offices_head_marker', expression: "head_marker is null or (head_marker = 1 and archived_at is null and role is not null and role in ('master', 'first-principal'))" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    name: p.string().length(120),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    description: p.text().nullable(),
    responsibilities: p.text().nullable(),
    seats: p.smallint().default(1), // how many people hold it at once (Stewards); deputies have the same number of seats
    sortOrder: p.integer().default(0),
    archivedAt: p.datetime().length(3).nullable(),
    body: p.string().length(8).default('lodge'),
    role: p.string().length(32).nullable(), // what the office is in its body, for features that must find it whatever it is called (the chapter's starting set sets it)
    headMarker: p.smallint().nullable(),
  },
})
export class Office extends OfficeSchema.class {}
OfficeSchema.setClass(Office)

// What an office grants, for the holder or for a deputy. The Administrator's holder set is not here: it is fixed in code and cannot be lost.
const OfficePermissionSchema = defineEntity({
  name: 'OfficePermission',
  tableName: 'office_permissions',
  uniques: [{ name: 'office_permissions_unique', properties: ['officeId', 'capacity', 'permission'] }],
  checks: [{ name: 'office_permissions_capacity', expression: "capacity is not null and capacity in ('holder', 'deputy')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    capacity: p.string().length(16),
    permission: p.string().length(64),
  },
})
export class OfficePermission extends OfficePermissionSchema.class {}
OfficePermissionSchema.setClass(OfficePermission)

// activeMarker is 1 while the assignment is active and NULL once ended: the unique key allows one active person per seat and unlimited history.
// The check says `is not null` out loud, because a check that comes out unknown passes.
const OfficeAssignmentSchema = defineEntity({
  name: 'OfficeAssignment',
  tableName: 'office_assignments',
  uniques: [{ name: 'office_assignments_seat_active', properties: ['officeId', 'capacity', 'seat', 'activeMarker'] }],
  indexes: [{ properties: ['userId'] }, { properties: ['transferId'] }],
  checks: [
    {
      name: 'office_assignments_marker_state',
      expression: '(ended_at is null and active_marker is not null and active_marker = 1) or (ended_at is not null and active_marker is null)',
    },
    { name: 'office_assignments_capacity_seat', expression: "capacity is not null and capacity in ('holder', 'deputy') and seat is not null and seat >= 1" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    userId: p.uuid(),
    startedAt: p.datetime().length(3),
    endedAt: p.datetime().length(3).nullable(),
    activeMarker: p.smallint().nullable(),
    capacity: p.string().length(16).default('holder'),
    seat: p.smallint().default(1),
    transferId: p.uuid().nullable(), // the handover that made it, once transfers exist
  },
})
export class OfficeAssignment extends OfficeAssignmentSchema.class {}
OfficeAssignmentSchema.setClass(OfficeAssignment)

// The tables below are used by src/modules/transfers (transfers, groups, approvals, invitations), handover (handover items), tasks and notices (docs/office-and-handover-model.md).

// A group of transfers that complete together (Installation night). status: open, completed, cancelled. The members' own effectiveAt stays empty: the group's applies.
const TransferGroupSchema = defineEntity({
  name: 'TransferGroup',
  tableName: 'transfer_groups',
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    name: p.string().length(120),
    effectiveAt: p.datetime().length(3).nullable(),
    status: p.string().length(16),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    body: p.string().length(8).default('lodge'), // an Installation is of one body; its offices are that body's, or the Administrator's
  },
})
export class TransferGroup extends TransferGroupSchema.class {}
TransferGroupSchema.setClass(TransferGroup)

// One handover. status: draft, awaiting_approval, invited, accepted, expired, arranged (these six are open; arranged is the Master Elect's route and has no invitation), and completed, rejected, declined, cancelled (closed).
// openMarker is 1 while open and NULL once closed, so one seat has at most one open handover and history is unlimited (the same device as
// office_assignments). The check ties the marker to the status and says `is not null` out loud.
const OfficeTransferSchema = defineEntity({
  name: 'OfficeTransfer',
  tableName: 'office_transfers',
  uniques: [{ name: 'office_transfers_seat_open', properties: ['officeId', 'capacity', 'seat', 'openMarker'] }],
  indexes: [{ properties: ['officeId', 'status'] }, { properties: ['status', 'effectiveAt'] }, { properties: ['groupId'] }],
  checks: [{
    name: 'office_transfers_open_status',
    expression: "(status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'arranged') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null)",
  }, {
    name: 'office_transfers_route',
    expression: "route is not null and route in ('invitation', 'installation')",
  }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    groupId: p.uuid().nullable(),
    outgoingAssignmentId: p.uuid().nullable(), // empty for a vacant office
    incomingEmail: p.string().length(120), // normalised
    incomingUserId: p.uuid().nullable(),
    capacity: p.string().length(16).default('holder'),
    seat: p.smallint().default(1),
    status: p.string().length(24),
    openMarker: p.smallint().nullable(),
    policy: p.json<Record<string, unknown>>().nullable(), // the lodge's rules, copied when the transfer starts
    effectiveAt: p.datetime().length(3).nullable(),
    invitationSeq: p.smallint().default(0), // how many invitations were asked for: a resend is a new one
    invitationRequestedAt: p.datetime().length(3).nullable(),
    acceptedAt: p.datetime().length(3).nullable(),
    heldAt: p.datetime().length(3).nullable(), // set by a restore: nothing moves until someone continues or cancels
    createdBy: p.uuid(),
    createdByOffice: p.uuid().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
    completedAt: p.datetime().length(3).nullable(),
    route: p.string().length(16).default('invitation'), // invitation: the person accepts; installation: arranged by the Master Elect, who asked them outside Akrogon
  },
})
export class OfficeTransfer extends OfficeTransferSchema.class {}
OfficeTransferSchema.setClass(OfficeTransfer)

// One decision a transfer needs, from one required office (the row for the transferred office itself is the holder's). decision is empty until
// somebody decides: approved or rejected. replaced: somebody else decided for a holder who cannot, with the reason.
const TransferApprovalSchema = defineEntity({
  name: 'TransferApproval',
  tableName: 'transfer_approvals',
  uniques: [{ name: 'transfer_approvals_unique', properties: ['transferId', 'requiredOfficeId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    transferId: p.uuid(),
    requiredOfficeId: p.uuid(),
    decidedBy: p.uuid().nullable(),
    decidedOffice: p.uuid().nullable(),
    decision: p.string().length(16).nullable(),
    replaced: p.boolean().default(false),
    reason: p.string().length(500).nullable(),
    decidedAt: p.datetime().length(3).nullable(),
  },
})
export class TransferApproval extends TransferApprovalSchema.class {}
TransferApprovalSchema.setClass(TransferApproval)

const HandoverItemSchema = defineEntity({
  name: 'HandoverItem',
  tableName: 'handover_items',
  indexes: [{ properties: ['transferId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    transferId: p.uuid(),
    title: p.string().length(200),
    required: p.boolean().default(false),
    sortOrder: p.integer().default(0), // the position
    completedBy: p.uuid().nullable(),
    completedAt: p.datetime().length(3).nullable(),
    acceptedRiskBy: p.uuid().nullable(), // who let the transfer go on with this required item unfinished
    note: p.text().nullable(), // the service keeps it to 500 characters
  },
})
export class HandoverItem extends HandoverItemSchema.class {}
HandoverItemSchema.setClass(HandoverItem)

// Work owned by the office, so it stays when the holder changes. status: open, done, cancelled.
const OfficeTaskSchema = defineEntity({
  name: 'OfficeTask',
  tableName: 'office_tasks',
  indexes: [{ properties: ['officeId', 'status'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    title: p.string().length(200),
    notes: p.text().nullable(),
    dueAt: p.datetime().length(3).nullable(),
    status: p.string().length(16).default('open'),
    createdBy: p.uuid(),
    createdByOffice: p.uuid().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    completedBy: p.uuid().nullable(),
    completedAt: p.datetime().length(3).nullable(),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate((task) => new Date(Math.max(Date.now(), task.updatedAt.getTime() + 1))), // always grows: a task's version is this time
  },
})
export class OfficeTask extends OfficeTaskSchema.class {}
OfficeTaskSchema.setClass(OfficeTask)

// Something a person is told, in words that come from `kind` in code: no free text, no address. officeName is the name as it was.
const NoticeSchema = defineEntity({
  name: 'Notice',
  tableName: 'notices',
  indexes: [{ properties: ['userId', 'readAt', 'createdAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    userId: p.uuid(),
    kind: p.string().length(48),
    officeId: p.uuid().nullable(),
    officeName: p.string().length(120).nullable(),
    recordType: p.string().length(64).nullable(),
    recordId: p.string().length(64).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    readAt: p.datetime().length(3).nullable(),
  },
})
export class Notice extends NoticeSchema.class {}
NoticeSchema.setClass(Notice)

// Single use, expiring, tied to one address and one purpose. Only the SHA-256 of the token is stored. Opening the link does nothing: the
// person signs in with this address and accepts. usedAt is set by a conditional update, so of two acceptances exactly one wins. A resend, a cancel
// or a restore sets expiresAt to now on the unused rows: there is no separate cancelled flag.
const InvitationSchema = defineEntity({
  name: 'Invitation',
  tableName: 'invitations',
  indexes: [{ properties: ['email'] }, { properties: ['expiresAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    tokenHash: p.string().length(64).unique(),
    email: p.string().length(254),
    purpose: p.string().length(32), // for example office_transfer
    subjectId: p.uuid().nullable(), // the record it is for, for example the transfer
    expiresAt: p.datetime().length(3),
    usedAt: p.datetime().length(3).nullable(),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class Invitation extends InvitationSchema.class {}
InvitationSchema.setClass(Invitation)
