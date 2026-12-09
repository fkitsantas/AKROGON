import { defineEntity, p } from '@mikro-orm/core'

// One row for each body that is open: slot 1 is the lodge and slot 2 the chapter (modules/offices/bodies.ts). A row that was never made means the lodge, so a lodge that has
// not saved its settings yet is open. The time zone, currency, date format and language belong to the whole installation (installation_settings): the four columns
// here are only read as a fall-back, and a chapter's row does not hold them.
const LodgeSettingsSchema = defineEntity({
  name: 'LodgeSettings',
  tableName: 'lodge_settings',
  checks: [{ name: 'lodge_settings_slots', expression: 'slot is not null and slot in (1, 2)' }],
  properties: {
    slot: p.smallint().primary().autoincrement(false),
    version: p.integer(),
    lodgeName: p.string().length(120),
    lodgeNumber: p.string().length(16),
    jurisdiction: p.string().length(120),
    currency: p.string().length(3).nullable(),
    financialYearStartMonth: p.smallint(),
    financialYearStartDay: p.smallint(),
    timezone: p.string().length(64).nullable(),
    dateFormat: p.string().length(16).nullable(),
    language: p.string().length(8).nullable(),
    closedAt: p.datetime().length(3).nullable(), // when the body was taken away; its offices were archived at the same moment
    updatedAt: p.datetime().length(3),
  },
})
export class LodgeSettings extends LodgeSettingsSchema.class {}
LodgeSettingsSchema.setClass(LodgeSettings)
