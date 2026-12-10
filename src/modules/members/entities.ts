import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// People and their membership of a body (docs/research/plan-members-and-files.md, sections 0 and 4). Plain uuid columns and no foreign keys, as everywhere.
// A person is one row; a membership is one row for each body (a lodge and a chapter), so statuses are per body. Degrees are not here: they live only in
// person_levels (a later step), and nothing that decides who may see what ever reads a date from this module.
// Not collected yet: phone, address, birth date, dietary. The email is only there to invite the person to link their sign-in to the record (a later step).
const PersonSchema = defineEntity({
  name: 'Person',
  tableName: 'people',
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    firstName: p.string().length(100),
    lastName: p.string().length(100),
    knownAs: p.string().length(100).nullable(),
    email: p.string().length(254).nullable(),
    userId: p.uuid().nullable().unique(), // the signed-in user linked to this record, once linking exists; many people may have none
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    deletedAt: p.datetime().length(3).nullable(),
    anonymisedAt: p.datetime().length(3).nullable(),
  },
})
export class Person extends PersonSchema.class {}
PersonSchema.setClass(Person)

// One row for each person and body. linkedAt says that the person's sign-in is linked for THIS body (link.ts). currentStatus is a copy of the active status row, written in the same transaction.
const MembershipSchema = defineEntity({
  name: 'Membership',
  tableName: 'memberships',
  uniques: [{ name: 'memberships_person_body', properties: ['personId', 'body'] }],
  indexes: [{ properties: ['body', 'currentStatus'] }],
  checks: [{ name: 'memberships_body', expression: "body is not null and body in ('lodge', 'chapter')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    personId: p.uuid(),
    body: p.string().length(8),
    membershipNumber: p.string().length(32).nullable(),
    currentStatus: p.string().length(16),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    linkedAt: p.datetime().length(3).nullable(), // set when this body's invitation was accepted; access in this body needs it (people.user_id is the person's one sign-in)
    erasedAt: p.datetime().length(3).nullable(), // set when this body erased the person's personal data (members/anonymise.ts): the body's records of them then show 'Former member'
  },
})
export class Membership extends MembershipSchema.class {}
MembershipSchema.setClass(Membership)

// The history of a membership's status. activeMarker is 1 on the one row that is current and NULL on the ended ones (the device of office_assignments), so
// two changes at once cannot leave two current rows. Dates are days, 'YYYY-MM-DD'. The reason is a code, never free text.
const MembershipStatusSchema = defineEntity({
  name: 'MembershipStatus',
  tableName: 'membership_statuses',
  uniques: [{ name: 'membership_statuses_active', properties: ['membershipId', 'activeMarker'] }],
  checks: [
    { name: 'membership_statuses_marker_state', expression: '(ends_on is null and active_marker is not null and active_marker = 1) or (ends_on is not null and active_marker is null)' },
    { name: 'membership_statuses_status', expression: "status is not null and status in ('active', 'suspended', 'resigned', 'ceased', 'excluded', 'deceased', 'transferred_out', 'honorary')" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    membershipId: p.uuid(),
    status: p.string().length(16),
    startsOn: p.string().length(10),
    endsOn: p.string().length(10).nullable(),
    reasonCode: p.string().length(24).nullable(),
    activeMarker: p.smallint().nullable(),
    setByUserId: p.uuid(),
    setByName: p.string().length(120),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class MembershipStatus extends MembershipStatusSchema.class {}
MembershipStatusSchema.setClass(MembershipStatus)
