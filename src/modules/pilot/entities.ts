import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

const PilotEventSchema = defineEntity({
  name: 'PilotEvent',
  tableName: 'pilot_events',
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    kind: p.string().length(32),
    processId: p.string().length(64),
    detail: p.json<Record<string, unknown>>(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class PilotEvent extends PilotEventSchema.class {}
PilotEventSchema.setClass(PilotEvent)
