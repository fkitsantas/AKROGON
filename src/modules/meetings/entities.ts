// Entities of the meetings module: Meeting, MeetingItem, MeetingWorkType, MeetingSummons, MeetingRecipient, MeetingReply and MeetingAttendance.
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

// The summons of a meeting (issue 146): what the Secretary prepares and sends. One per meeting. `sentAt` empty is a summons not yet sent. The price is money in minor units (bigint, as the finance
// phase will want it); nothing is taken here.
const MeetingSummonsSchema = defineEntity({
  name: 'MeetingSummons',
  tableName: 'meeting_summons',
  uniques: [{ name: 'meeting_summons_meeting', properties: ['meetingId'] }],
  checks: [{ name: 'meeting_summons_price', expression: 'dining_price is null or dining_price >= 0' }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    meetingId: p.uuid(),
    body: p.string().length(8),
    business: p.text().nullable(), // the service keeps it to 4000 characters
    diningOffered: p.boolean().default(false),
    diningDetails: p.string().length(300).nullable(),
    diningPrice: p.bigint('number').nullable(), // minor units
    replyBy: p.datetime().length(3).nullable(), // the end of the last day for replies, in the lodge's zone, as an instant; the summons cannot be sent without it, and members' replies close after it
    revision: p.integer().default(1), // grows with every change after the first save; the key of the "changed" email carries it, so one change is one email to each member
    sentAt: p.datetime().length(3).nullable(),
    sentBy: p.uuid().nullable(),
    createdBy: p.uuid(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate((s) => new Date(Math.max(Date.now(), s.updatedAt.getTime() + 1))),
  },
})
export class MeetingSummons extends MeetingSummonsSchema.class {}
MeetingSummonsSchema.setClass(MeetingSummons)

// One row for each person the summons was sent to. The reply link's token is made by the mail job: only its SHA-256 is kept, never the token. The address is read when the job runs and is not copied.
const MeetingRecipientSchema = defineEntity({
  name: 'MeetingRecipient',
  tableName: 'meeting_recipients',
  uniques: [{ name: 'meeting_recipients_person', properties: ['meetingId', 'personId'] }, { name: 'meeting_recipients_token', properties: ['tokenHash'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    meetingId: p.uuid(),
    personId: p.uuid(),
    tokenHash: p.string().length(64).nullable(), // empty until the job makes the link
    expiresAt: p.datetime().length(3).nullable(),
    mailedAt: p.datetime().length(3).nullable(),
    sendSeq: p.integer().default(1), // the job's key carries it: pressing Send again after a failed or uncertain send makes the next number, so the job can be made again
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MeetingRecipient extends MeetingRecipientSchema.class {}
MeetingRecipientSchema.setClass(MeetingRecipient)

// A member's answer: attending yes or no, dining (empty when no dinner is offered or they do not attend), guests, and how it came. One for each meeting and person; a second answer replaces the first.
const MeetingReplySchema = defineEntity({
  name: 'MeetingReply',
  tableName: 'meeting_replies',
  uniques: [{ name: 'meeting_replies_person', properties: ['meetingId', 'personId'] }],
  checks: [
    { name: 'meeting_replies_attending', expression: "attending is not null and attending in ('yes', 'no')" },
    { name: 'meeting_replies_via', expression: "via is not null and via in ('link', 'app', 'office')" },
    { name: 'meeting_replies_guests', expression: 'guests >= 0 and guests <= 10' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    meetingId: p.uuid(),
    personId: p.uuid(),
    attending: p.string().length(3),
    dining: p.boolean().nullable(),
    guests: p.smallint().default(0),
    guestNote: p.string().length(200).nullable(),
    via: p.string().length(6), // link: the email's link; app: the member; office: the Secretary or Director of Ceremonies, who may record a reply after the date
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
  },
})
export class MeetingReply extends MeetingReplySchema.class {}
MeetingReplySchema.setClass(MeetingReply)

// Who was present: a member (personId) or a visitor (name and lodge), never both. The list of a meeting is replaced as a whole in one transaction.
const MeetingAttendanceSchema = defineEntity({
  name: 'MeetingAttendance',
  tableName: 'meeting_attendance',
  indexes: [{ properties: ['meetingId'] }],
  checks: [{ name: 'meeting_attendance_who', expression: '(person_id is not null and visitor_name is null and visitor_lodge is null) or (person_id is null and visitor_name is not null)' }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    meetingId: p.uuid(),
    personId: p.uuid().nullable(),
    visitorName: p.string().length(120).nullable(),
    visitorLodge: p.string().length(150).nullable(),
    recordedBy: p.uuid(),
    recordedAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MeetingAttendance extends MeetingAttendanceSchema.class {}
MeetingAttendanceSchema.setClass(MeetingAttendance)
