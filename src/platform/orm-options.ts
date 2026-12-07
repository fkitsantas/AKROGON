import { Migrator } from '@mikro-orm/migrations'
import { PilotEvent } from '../modules/pilot/entities.ts'

// Shared by the app and the migration generator, so both always see the same models.
export const ormOptions = (postgres: boolean) => ({
  entities: [PilotEvent],
  extensions: [Migrator],
  ensureDatabase: false,
  forceUtcTimezone: true,
  ...(postgres ? {} : { charset: 'utf8mb4', collate: 'utf8mb4_bin' }),
})
