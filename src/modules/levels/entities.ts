import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// A person's degree in a body, and their title (docs/research/plan-members-and-files.md, section 7). Plain uuid columns and no foreign keys, as everywhere. The database holds
// only the rank, 1 to 4 (the words are in ladder.ts). A row is never changed except to void it, and never deleted: the degree is the highest row that is not voided, and the list
// of rows is the history. Nothing here is read to decide access except through levels/rank.ts, which memberAccess uses.
const PersonLevelSchema = defineEntity({
  name: 'PersonLevel',
  tableName: 'person_levels',
  indexes: [{ properties: ['personId', 'body', 'voidedAt'] }],
  checks: [
    { name: 'person_levels_rank', expression: 'degree_rank is not null and degree_rank between 1 and 4' },
    { name: 'person_levels_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'person_levels_source', expression: "source is not null and source in ('here', 'elsewhere')" },
    { name: 'person_levels_void_state', expression: '(voided_at is null and voided_by_user_id is null and void_reason is null) or (voided_at is not null and voided_by_user_id is not null and void_reason is not null)' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    personId: p.uuid(),
    body: p.string().length(8),
    degreeRank: p.smallint(), // not `rank`: RANK is a reserved word of MySQL 8
    onDate: p.string().length(10).nullable(), // the day the degree was taken, when known
    source: p.string().length(10), // 'here' or 'elsewhere'
    setByUserId: p.uuid(),
    setByName: p.string().length(120),
    setByOffice: p.string().length(120).nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    voidedAt: p.datetime().length(3).nullable(),
    voidedByUserId: p.uuid().nullable(),
    voidReason: p.string().length(16).nullable(), // a code: mistake, not_confirmed, other
  },
})
export class PersonLevel extends PersonLevelSchema.class {}
PersonLevelSchema.setClass(PersonLevel)

// The style chosen by hand for one person in one body (a Grand rank). Absent when the suggestion from the degree is right. Display only.
const PersonTitleSchema = defineEntity({
  name: 'PersonTitle',
  tableName: 'person_titles',
  uniques: [{ name: 'person_titles_person_body', properties: ['personId', 'body'] }],
  checks: [{ name: 'person_titles_body', expression: "body is not null and body in ('lodge', 'chapter')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    personId: p.uuid(),
    body: p.string().length(8),
    override: p.string().length(24),
    setByUserId: p.uuid(),
    setAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class PersonTitle extends PersonTitleSchema.class {}
PersonTitleSchema.setClass(PersonTitle)
