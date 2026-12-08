import { defineEntity, p } from '@mikro-orm/core'

// One lodge per installation, enforced by the database: the primary key can only be 1.
const LodgeSettingsSchema = defineEntity({
  name: 'LodgeSettings',
  tableName: 'lodge_settings',
  checks: [{ name: 'lodge_settings_one_row', expression: 'slot = 1' }],
  properties: {
    slot: p.smallint().primary().autoincrement(false),
    version: p.integer(),
    lodgeName: p.string().length(120),
    lodgeNumber: p.string().length(16),
    jurisdiction: p.string().length(120),
    currency: p.string().length(3),
    financialYearStartMonth: p.smallint(),
    financialYearStartDay: p.smallint(),
    timezone: p.string().length(64),
    dateFormat: p.string().length(16),
    language: p.string().length(8),
    updatedAt: p.datetime().length(3),
  },
})
export class LodgeSettings extends LodgeSettingsSchema.class {}
LodgeSettingsSchema.setClass(LodgeSettings)
