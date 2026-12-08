import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Plain uuid columns with indexes, and no database foreign keys: a restore has no load order for them (docs/database-strategy.md). The links are
// kept by the services. Every column added after Phase 1 has a database default, because the Administrator's rows already exist and no migration
// inserts or rewrites rows (a restore rebuilds the tables with the migrations and then loads the rows).

// The Administrator's id is fixed in code (permissions.ts). Its row is made by the first Administrator's action, the others by the offices page.
const OfficeSchema = defineEntity({
  name: 'Office',
  tableName: 'offices',
  checks: [{ name: 'offices_seats', expression: 'seats is not null and seats >= 1' }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    name: p.string().length(120).unique(),
    description: p.text().nullable(),
    responsibilities: p.text().nullable(),
    seats: p.smallint().default(1), // how many people hold it at once (Stewards); deputies have the same number of seats
    sortOrder: p.integer().default(0),
    archivedAt: p.datetime().length(3).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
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
    capacity: p.string().length(16).default('holder'),
    seat: p.smallint().default(1),
    startedAt: p.datetime().length(3),
    endedAt: p.datetime().length(3).nullable(),
    activeMarker: p.smallint().nullable(),
    transferId: p.uuid().nullable(), // the handover that made it, once transfers exist
  },
})
export class OfficeAssignment extends OfficeAssignmentSchema.class {}
OfficeAssignmentSchema.setClass(OfficeAssignment)

// The tables below have no service yet: transfers, invitations and tasks come next (docs/office-and-handover-model.md).
// One handover. status: draft, awaiting_approval, invited, accepted, completed, rejected, declined, expired, cancelled.
const OfficeTransferSchema = defineEntity({
  name: 'OfficeTransfer',
  tableName: 'office_transfers',
  indexes: [{ properties: ['officeId', 'status'] }, { properties: ['status', 'effectiveAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    outgoingAssignmentId: p.uuid().nullable(), // empty for a vacant office
    incomingEmail: p.string().length(254),
    incomingUserId: p.uuid().nullable(),
    capacity: p.string().length(16).default('holder'),
    seat: p.smallint().default(1),
    status: p.string().length(24),
    policy: p.json<Record<string, unknown>>().nullable(), // the lodge's rules, copied when the transfer starts
    effectiveAt: p.datetime().length(3).nullable(),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    completedAt: p.datetime().length(3).nullable(),
  },
})
export class OfficeTransfer extends OfficeTransferSchema.class {}
OfficeTransferSchema.setClass(OfficeTransfer)

// One decision a transfer needs, from one required office. decision is empty until somebody decides: approved or rejected.
const TransferApprovalSchema = defineEntity({
  name: 'TransferApproval',
  tableName: 'transfer_approvals',
  uniques: [{ name: 'transfer_approvals_unique', properties: ['transferId', 'requiredOfficeId'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    transferId: p.uuid(),
    requiredOfficeId: p.uuid(),
    decidedBy: p.uuid().nullable(),
    decision: p.string().length(16).nullable(),
    reason: p.string().length(500).nullable(), // when somebody else decides for a holder who cannot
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
    sortOrder: p.integer().default(0),
    completedBy: p.uuid().nullable(),
    completedAt: p.datetime().length(3).nullable(),
    note: p.text().nullable(),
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
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class OfficeTask extends OfficeTaskSchema.class {}
OfficeTaskSchema.setClass(OfficeTask)

// Single use, expiring, tied to one address and one purpose. Only the SHA-256 of the token is stored. Opening the link does nothing: the
// person signs in with this address and accepts. usedAt is set by a conditional update, so of two acceptances exactly one wins.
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
