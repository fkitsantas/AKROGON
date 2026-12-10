import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// The minutes of a held meeting (docs/research/plan-minutes.md). Plain uuid columns with indexes and no foreign keys (docs/database-strategy.md); the services keep the links.
// One set of minutes per meeting. Its text is only in minutes_versions, which are added and never changed: a correction of confirmed minutes is a new version, and the old stay.
// `chair_person_id` is the Master or First Principal who presided over the confirming meeting; their name is read from the person when shown (an erased person shows as such).
const MinutesSchema = defineEntity({
  name: 'Minutes',
  tableName: 'minutes',
  uniques: [{ name: 'minutes_meeting', properties: ['meetingId'] }],
  indexes: [{ properties: ['body', 'status'] }],
  checks: [
    { name: 'minutes_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'minutes_status', expression: "status is not null and status in ('draft', 'confirmed')" },
    { name: 'minutes_min_rank', expression: 'min_rank is not null and min_rank between 1 and 4' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    meetingId: p.uuid(),
    minRank: p.smallint(),
    status: p.string().length(10).default('draft'),
    confirmedByMeetingId: p.uuid().nullable(),
    confirmedAt: p.datetime().length(3).nullable(),
    chairPersonId: p.uuid().nullable(),
    pdfFileId: p.uuid().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class Minutes extends MinutesSchema.class {}
MinutesSchema.setClass(Minutes)

// One version of the text of some minutes: added, never changed. `authorName` is a copy that erasure may rename to 'Former member' (authors.ts); the user id stays.
const MinutesVersionSchema = defineEntity({
  name: 'MinutesVersion',
  tableName: 'minutes_versions',
  uniques: [{ name: 'minutes_versions_number', properties: ['minutesId', 'number'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    minutesId: p.uuid(),
    number: p.integer(),
    text: p.text(),
    reason: p.string().length(300).nullable(), // a correction of confirmed minutes says why
    authorUserId: p.uuid(),
    authorName: p.string().length(120),
    authorOffice: p.string().length(120),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MinutesVersion extends MinutesVersionSchema.class {}
MinutesVersionSchema.setClass(MinutesVersion)
