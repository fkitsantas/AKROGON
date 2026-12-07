import { defineEntity, p, type Options } from '@mikro-orm/core'
import { Migrator } from '@mikro-orm/migrations'
import { randomUUID } from 'node:crypto'
const V2 = process.env.MODEL === '2'
const OfficeS = defineEntity({ name: 'Office', tableName: 'offices', properties: {
  id: p.uuid().primary().onCreate(() => randomUUID()),
  name: p.string().length(200),
  email: p.string().length(191).unique(),
  feeMinor: p.bigint('bigint'),
  enabled: p.boolean(),
  settings: p.json<any>(),
  createdAt: p.datetime().length(3),
  ...(V2 ? { description: p.string().length(500).nullable() } : {}),
} })
export class Office extends OfficeS.class {}
OfficeS.setClass(Office)
const AssignmentS = defineEntity({ name: 'Assignment', tableName: 'office_assignments',
  checks: [{ name: 'ck_active_key', expression: '(ended_at is null and active_key is not null) or (ended_at is not null and active_key is null)' }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    office: () => p.manyToOne(Office),
    holderId: p.uuid(),
    activeKey: p.uuid().nullable().unique(),
    startedAt: p.datetime().length(3),
    endedAt: p.datetime().length(3).nullable(),
  } })
export class Assignment extends AssignmentS.class {}
AssignmentS.setClass(Assignment)
const JobS = defineEntity({ name: 'Job', tableName: 'jobs',
  indexes: [{ properties: ['status', 'runAt'] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    idempotencyKey: p.string().length(191).unique(),
    status: p.string().length(16).default('queued'),
    claimToken: p.uuid().nullable(),
    runAt: p.datetime().length(3),
  } })
export class Job extends JobS.class {}
JobS.setClass(Job)

export async function open(url: string, server: string, extra: any = {}) {
  const pgsql = url.startsWith('postgres')
  const { MikroORM } = (pgsql ? await import('@mikro-orm/postgresql') : server === 'mariadb' ? await import('@mikro-orm/mariadb') : await import('@mikro-orm/mysql')) as any
  const dir = './migrations/' + (pgsql ? 'postgres' : 'mysql')
  return MikroORM.init({ clientUrl: url, entities: [Office, Assignment, Job], extensions: [Migrator], ensureDatabase: false,
    forceUtcTimezone: true, pool: { max: 5 }, ...(pgsql ? {} : { charset: 'utf8mb4', collate: 'utf8mb4_bin' }),
    migrations: { path: dir, snapshotName: '.snapshot', snapshotOnMigrate: false, ...extra } })
}
