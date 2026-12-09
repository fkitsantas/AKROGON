import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Plain uuid columns with indexes, and no database foreign keys (docs/database-strategy.md): the services keep the links. The checks say `is not null` out loud,
// because a check that comes out unknown passes. Times are UTC instants; `zone` is the installation's zone when the meeting was made or its time last edited,
// so that warnings and display stay put if the setting changes later (the instants never move).

// kind: regular, installation, emergency, rehearsal, other. status: planned, held, cancelled.
const MeetingSchema = defineEntity({
  name: 'Meeting',
  tableName: 'meetings',
  // The same slot twice is a double submit of a pattern, not a second meeting.
  uniques: [{ name: 'meetings_slot', properties: ['body', 'startsAt', 'kind'] }],
  indexes: [{ properties: ['body', 'startsAt'] }, { properties: ['status'] }],
  checks: [
    { name: 'meetings_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'meetings_kind', expression: "kind is not null and kind in ('regular', 'installation', 'emergency', 'rehearsal', 'other')" },
    { name: 'meetings_status', expression: "status is not null and status in ('planned', 'held', 'cancelled')" },
    { name: 'meetings_times', expression: 'ends_at > starts_at' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    kind: p.string().length(16).default('regular'),
    status: p.string().length(12).default('planned'),
    title: p.string().length(150).nullable(),
    startsAt: p.datetime().length(3),
    endsAt: p.datetime().length(3), // the Installation takes effect at it
    zone: p.string().length(64),
    place: p.string().length(200).nullable(),
    notes: p.text().nullable(), // the service keeps it to 2000 characters
    dispensationNote: p.string().length(300).nullable(),
    createdBy: p.uuid(),
    createdByOffice: p.uuid().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate((meeting) => new Date(Math.max(Date.now(), meeting.updatedAt.getTime() + 1))), // always grows: the meeting's version is this time
  },
})
export class Meeting extends MeetingSchema.class {}
MeetingSchema.setClass(Meeting)

// The work to be done at a meeting, in order. The index on (meetingId, position) is not unique: a reorder rewrites positions in one transaction, and a unique key
// collides midway on MySQL. The title is copied from the type or typed freely, so renaming a type never rewrites history.
const MeetingItemSchema = defineEntity({
  name: 'MeetingItem',
  tableName: 'meeting_items',
  indexes: [{ properties: ['meetingId', 'position'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    meetingId: p.uuid(),
    position: p.integer(),
    typeId: p.uuid().nullable(),
    title: p.string().length(150),
    detail: p.text().nullable(), // the service keeps it to 2000 characters
    officeId: p.uuid().nullable(), // the office responsible, of the meeting's body (checked by the service)
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
  },
})
export class MeetingItem extends MeetingItemSchema.class {}
MeetingItemSchema.setClass(MeetingItem)

// What a lodge adds to the standard list of work (which is in code, not stored).
const MeetingWorkTypeSchema = defineEntity({
  name: 'MeetingWorkType',
  tableName: 'meeting_work_types',
  uniques: [{ name: 'meeting_work_types_body_name', properties: ['body', 'name'] }],
  checks: [{ name: 'meeting_work_types_body', expression: "body is not null and body in ('lodge', 'chapter')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    name: p.string().length(150),
    sortOrder: p.integer().default(0),
    archivedAt: p.datetime().length(3).nullable(),
  },
})
export class MeetingWorkType extends MeetingWorkTypeSchema.class {}
MeetingWorkTypeSchema.setClass(MeetingWorkType)
