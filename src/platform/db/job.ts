// The `jobs` table (see jobs.ts for the runner in the platform folder, and the enqueue helper beside this file).

import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// The queue (docs/architecture.md, "Background work"). States:
//   queued     waiting for its run time
//   running    a runner holds it until lease_until; lease_token says which runner
//   done       finished
//   failed     gave up after the allowed attempts
//   uncertain  the runner died while the job may already have had an outside effect (a sent email): a person decides
// error holds a short code, never a message: messages can carry personal data or secrets.
const JobSchema = defineEntity({
  name: 'Job',
  tableName: 'jobs',
  indexes: [{ properties: ['status', 'runAt'] }, { properties: ['status', 'finishedAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    kind: p.string().length(64),
    payload: p.json<Record<string, unknown>>(), // small, and never a secret
    idempotencyKey: p.string().length(191).unique(),
    status: p.string().length(16).default('queued'),
    runAt: p.datetime().length(3),
    attempts: p.integer().default(0),
    leaseToken: p.uuid().nullable(),
    leaseUntil: p.datetime().length(3).nullable(),
    error: p.string().length(32).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    finishedAt: p.datetime().length(3).nullable(),
  },
})
export class Job extends JobSchema.class {}
JobSchema.setClass(Job)
