import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// The Master Elect and the Installation (docs/research/plan-calendar-and-master-elect.md). Plain uuid columns with indexes and no foreign keys, as in
// the offices module. The plan sits above an ordinary transfer group: group_id and office_transfers.group_id are the only link between them.

// One plan per Installation. state: elect (chosen, not confirmed), confirmed (the group and its transfers exist), done, cancelled. openMarker is 1 while
// the plan is elect or confirmed and NULL after, so a body has at most one open plan and history is unlimited (the device of office_transfers).
const InstallationPlanSchema = defineEntity({
  name: 'InstallationPlan',
  tableName: 'installation_plans',
  uniques: [{ name: 'installation_plans_open', properties: ['body', 'openMarker'] }],
  checks: [
    { name: 'installation_plans_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'installation_plans_open_marker', expression: "(state in ('elect', 'confirmed') and open_marker is not null and open_marker = 1) or (state in ('done', 'cancelled') and open_marker is null)" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    state: p.string().length(12),
    openMarker: p.smallint().nullable(),
    meetingId: p.uuid().nullable(), // the Installation meeting; required to confirm
    effectiveAt: p.datetime().length(3).nullable(), // a copy of the meeting's end, kept by the meeting hook; the plan's own date when there is no transfer
    groupId: p.uuid().nullable(), // made at confirm, and only when at least one transfer exists
    principalsAppoint: p.boolean().default(false), // chapter only: the Principals appoint the other officers
    setBy: p.uuid(),
    setByOffice: p.uuid().nullable(),
    reason: p.string().length(200).nullable(), // the Administrator's reason, when the Master cannot act
    confirmedBy: p.uuid().nullable(),
    confirmedAt: p.datetime().length(3).nullable(),
    doneAt: p.datetime().length(3).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
  },
})
export class InstallationPlan extends InstallationPlanSchema.class {}
InstallationPlanSchema.setClass(InstallationPlan)

// A chair filled by election (lodge: the Master; chapter: the three Principals). choice: suggested, other, continues. electedHow: ballot, sole_nominee;
// electedHow is required unless the choice is continues (a service rule); electedMeetingId is not set yet (setElect writes null).
const InstallationChairSchema = defineEntity({
  name: 'InstallationChair',
  tableName: 'installation_chairs',
  uniques: [{ name: 'installation_chairs_unique', properties: ['planId', 'officeId'] }],
  checks: [{ name: 'installation_chairs_choice', expression: "choice is not null and choice in ('suggested', 'other', 'continues')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    planId: p.uuid(),
    officeId: p.uuid(),
    choice: p.string().length(16),
    electUserId: p.uuid().nullable(),
    electEmail: p.string().length(120),
    electedMeetingId: p.uuid().nullable(),
    electedHow: p.string().length(12).nullable(),
    dispensationNote: p.string().length(300).nullable(),
    previousUserId: p.uuid().nullable(),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
  },
  indexes: [{ properties: ['planId'] }],
})
export class InstallationChair extends InstallationChairSchema.class {}
InstallationChairSchema.setClass(InstallationChair)

// One office seat of next year's officers. outcome is empty until decided: person, kept, vacant. revision goes up whenever the address changes.
// Deputies are not arranged here (a stated limit), so there is no capacity column: it is always the holder's.
const InstallationItemSchema = defineEntity({
  name: 'InstallationItem',
  tableName: 'installation_items',
  uniques: [{ name: 'installation_items_unique', properties: ['planId', 'officeId', 'seat'] }],
  indexes: [{ properties: ['planId'] }],
  checks: [{ name: 'installation_items_outcome', expression: "outcome is null or outcome in ('person', 'kept', 'vacant')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    planId: p.uuid(),
    officeId: p.uuid(),
    seat: p.smallint().default(1),
    outcome: p.string().length(8).nullable(),
    email: p.string().length(120).nullable(),
    revision: p.smallint().default(0),
    transferId: p.uuid().nullable(),
    recordOnly: p.boolean().default(false), // the person was elected: the screen records the result and sends nothing to ask
    appliedAssignmentId: p.uuid().nullable(), // set at completion for kept, to count years
    updatedBy: p.uuid(),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
  },
})
export class InstallationItem extends InstallationItemSchema.class {}
InstallationItemSchema.setClass(InstallationItem)

// What was, or is to be, emailed to an address; also the memory of the address. kind: welcome, withdrawn, moved, cancelled.
const InstallationMailSchema = defineEntity({
  name: 'InstallationMail',
  tableName: 'installation_mails',
  uniques: [{ name: 'installation_mails_unique', properties: ['itemId', 'kind', 'revision', 'seq'] }],
  indexes: [{ properties: ['planId'] }],
  checks: [{ name: 'installation_mails_kind', expression: "kind is not null and kind in ('welcome', 'withdrawn', 'moved', 'cancelled')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    planId: p.uuid(),
    itemId: p.uuid(),
    kind: p.string().length(12),
    email: p.string().length(120),
    revision: p.smallint(),
    seq: p.smallint().default(1),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class InstallationMail extends InstallationMailSchema.class {}
InstallationMailSchema.setClass(InstallationMail)
