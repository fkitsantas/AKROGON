import { defineEntity, p } from '@mikro-orm/core'

// What belongs to the whole installation, not to one lodge (docs/research/plan-lodge-and-chapter.md, section 1). One row, made by the first change.
// For now only the look; #93 adds the shared settings to this same table. No row, or an older backup without the table, means the default look.
const InstallationSettingsSchema = defineEntity({
  name: 'InstallationSettings',
  tableName: 'installation_settings',
  checks: [
    { name: 'installation_settings_one_row', expression: 'slot = 1' },
    { name: 'installation_settings_look', expression: "look in ('full', 'original')" },
  ],
  properties: {
    slot: p.smallint().primary().autoincrement(false),
    look: p.string().length(8),
    updatedAt: p.datetime().length(3),
  },
})
export class InstallationSettings extends InstallationSettingsSchema.class {}
InstallationSettingsSchema.setClass(InstallationSettings)
