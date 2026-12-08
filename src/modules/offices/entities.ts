import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Phase 1 has one office, the Administrator, whose id is fixed in code (permissions.ts). The first Administrator's action makes the row.
const OfficeSchema = defineEntity({
  name: 'Office',
  tableName: 'offices',
  properties: {
    id: p.uuid().primary(),
    name: p.string().length(120).unique(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class Office extends OfficeSchema.class {}
OfficeSchema.setClass(Office)

// activeMarker is 1 while the assignment is active and NULL once ended: the unique key allows one active holder per office and unlimited history.
const OfficeAssignmentSchema = defineEntity({
  name: 'OfficeAssignment',
  tableName: 'office_assignments',
  uniques: [{ properties: ['officeId', 'activeMarker'] }],
  indexes: [{ properties: ['userId'] }],
  checks: [{
    name: 'office_assignments_active_marker',
    expression: '(ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null)',
  }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    officeId: p.uuid(),
    userId: p.uuid(),
    startedAt: p.datetime().length(3),
    endedAt: p.datetime().length(3).nullable(),
    activeMarker: p.smallint().nullable(),
  },
})
export class OfficeAssignment extends OfficeAssignmentSchema.class {}
OfficeAssignmentSchema.setClass(OfficeAssignment)
