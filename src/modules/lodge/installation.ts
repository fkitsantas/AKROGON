import { defineEntity, p } from '@mikro-orm/core'

// What belongs to the whole installation, not to one lodge (docs/research/plan-lodge-and-chapter.md, section 1). One row, made by the first change.
// The look, and the choices that are one for the lodge and the chapter so that a shared page never shows two (modules/lodge/shared.ts reads them). Every column but the look,
// the join style and the switches may be empty: the reader then falls back to the lodge's own row, and then to the defaults. No row, or an older backup without the table, means the default look.
const InstallationSettingsSchema = defineEntity({
  name: 'InstallationSettings',
  tableName: 'installation_settings',
  checks: [
    { name: 'installation_settings_one_row', expression: 'slot = 1' },
    { name: 'installation_settings_look', expression: "look in ('full', 'original')" },
    { name: 'installation_settings_join', expression: "join_style is not null and join_style in ('soft', 'line')" },
  ],
  properties: {
    slot: p.smallint().primary().autoincrement(false),
    look: p.string().length(8),
    updatedAt: p.datetime().length(3),
    version: p.integer().default(0),
    sharedName: p.string().length(120).nullable(), // what an email or a page says when it is not about one body
    joinStyle: p.string().length(8).default('soft'), // how the blue and the red meet for a member of both: soft or line
    timezone: p.string().length(64).nullable(),
    currency: p.string().length(3).nullable(),
    dateFormat: p.string().length(16).nullable(),
    language: p.string().length(8).nullable(),
    filesQuotaBytes: p.bigint('number').nullable(), // the most the files may take (live files plus open uploads); empty means the default, 10 GiB (modules/files/upload-rules.ts)
    contactsLodge: p.boolean().default(false), // the lodge keeps members' phone and address (off until the lodge switches it on; members/contacts.ts)
    contactsChapter: p.boolean().default(false),
  },
})
export class InstallationSettings extends InstallationSettingsSchema.class {}
InstallationSettingsSchema.setClass(InstallationSettings)
