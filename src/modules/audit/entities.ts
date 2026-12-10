import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Rows are only ever added, except that the erasure of a former member (members/personal.ts) replaces the name copied into actorName with 'Former member'; the id stays. Names are copied in as they were at the time, so a later rename or handover never changes history.
// actorId and officeId are empty when the actor is not a person acting in an office: the setup code, the maintenance code, the pilot secret and the schedule.
const AuditEntrySchema = defineEntity({
  name: 'AuditEntry',
  tableName: 'audit_entries',
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    actorKind: p.string().length(32),
    actorId: p.uuid().nullable(),
    actorName: p.string().length(120),
    officeId: p.uuid().nullable(),
    officeName: p.string().length(120).nullable(),
    action: p.string().length(64),
    recordType: p.string().length(64),
    recordId: p.string().length(64),
    changes: p.json<Record<string, { from: unknown; to: unknown }>>().nullable(),
    result: p.string().length(16),
    createdAt: p.datetime().length(3).onCreate(() => new Date()).index(),
    subjectOfficeId: p.uuid().nullable().index(), // the office the entry is about, so one office's history can be found
    body: p.string().length(8).nullable(), // the body the entry is about; empty for what concerns the whole installation (backups, updates, the Administrator)
    visibleRank: p.smallint().nullable(), // an entry about a file at this degree is shown only to a member who may open that degree in the entry's body; empty: to everyone who may see the history
  },
})
export class AuditEntry extends AuditEntrySchema.class {}
AuditEntrySchema.setClass(AuditEntry)
