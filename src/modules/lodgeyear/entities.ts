import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// The lodge year (docs/research/plan-lodge-year.md). Plain uuid columns, no foreign keys, as elsewhere. The checks say `is not null` out loud, because a check
// that comes out unknown passes.

// One by-law date of a body: a day and month each year, and how many days before it the offices are reminded.
const LodgeYearDateSchema = defineEntity({
  name: 'LodgeYearDate',
  tableName: 'lodge_year_dates',
  uniques: [{ name: 'lodge_year_dates_body_kind', properties: ['body', 'kind'] }],
  checks: [
    { name: 'lodge_year_dates_body', expression: "body is not null and body in ('lodge', 'chapter')" },
    { name: 'lodge_year_dates_kind', expression: "kind is not null and kind in ('election', 'installation', 'year_end', 'accounts')" },
    { name: 'lodge_year_dates_month', expression: 'month is not null and month >= 1 and month <= 12' },
    { name: 'lodge_year_dates_day', expression: 'day is not null and day >= 1 and day <= 31' },
    { name: 'lodge_year_dates_return_months', expression: 'return_months is not null and return_months >= 1 and return_months <= 6' },
    { name: 'lodge_year_dates_lead', expression: 'lead_days is not null and lead_days >= 0 and lead_days <= 120' },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    kind: p.string().length(16),
    month: p.smallint(),
    day: p.smallint(),
    leadDays: p.smallint().default(30),
    setBy: p.uuid(), // the person who last set it: the reminders' tasks are made in their name, as the office's own
    setByOffice: p.uuid().nullable(),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    updatedAt: p.datetime().length(3).onCreate(() => new Date()).onUpdate(() => new Date()),
    // After the columns of the first migration (the restore test compares the order).
    returnMonths: p.smallint().default(1), // only the year end uses it: the annual return is due this many months after it [CHECK 146]
  },
})
export class LodgeYearDate extends LodgeYearDateSchema.class {}
LodgeYearDateSchema.setClass(LodgeYearDate)

// The proof that one occurrence was reminded: the same (body, kind, day) cannot be written twice, so a job that runs again does nothing.
// kind is a date's kind or return_due (derived from year_end).
const LodgeYearReminderSchema = defineEntity({
  name: 'LodgeYearReminder',
  tableName: 'lodge_year_reminders',
  uniques: [{ name: 'lodge_year_reminders_once', properties: ['body', 'kind', 'occursOn'] }],
  checks: [{ name: 'lodge_year_reminders_body', expression: "body is not null and body in ('lodge', 'chapter')" }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    dateId: p.uuid(),
    body: p.string().length(8),
    kind: p.string().length(16),
    occursOn: p.string().length(10), // the day, "2027-03-15"
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
  },
})
export class LodgeYearReminder extends LodgeYearReminderSchema.class {}
LodgeYearReminderSchema.setClass(LodgeYearReminder)
