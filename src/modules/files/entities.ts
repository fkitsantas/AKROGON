import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Tables for files kept by degree (docs/research/plan-members-and-files.md, sections 8 and 9). Only the tables: no service, page or upload yet.
// Plain uuid columns and no foreign keys, as everywhere (a restore has no load order for them). The bytes are on disk (src/platform/filestore.ts), not in the database.
// No column refers to a member's table: who added a file is a copy of their user id, name and office. `size` is in bytes and is checked against the one limit,
// MAX_FILE_BYTES below. `delete_after` is when the sweep may unlink a removed file's bytes.
export const MAX_FILE_BYTES = 150 * 2 ** 20
const FileSchema = defineEntity({
  name: 'File',
  tableName: 'files',
  indexes: [{ properties: ['body', 'minRank', 'removedAt'] }, { properties: ['createdAt'] }],
  checks: [
    { name: 'files_min_rank', expression: 'min_rank is not null and min_rank between 1 and 4' },
    { name: 'files_size', expression: `size is not null and size between 1 and ${MAX_FILE_BYTES}` },
    { name: 'files_kind', expression: "kind is not null and kind in ('pdf', 'epub', 'mobi', 'jpeg', 'png', 'webp', 'heic')" },
    { name: 'files_body', expression: "body is not null and body in ('lodge', 'chapter')" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    minRank: p.smallint(),
    title: p.string().length(150),
    description: p.string().length(500).nullable(),
    fileName: p.string().length(100),
    size: p.bigint('number'),
    kind: p.string().length(8),
    sha256: p.string().length(64).columnType('char(64)'),
    addedByUserId: p.uuid(),
    addedByName: p.string().length(120),
    addedByOffice: p.string().length(120),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    removedAt: p.datetime().length(3).nullable(),
    removedByUserId: p.uuid().nullable(),
    deleteAfter: p.datetime().length(3).nullable(),
    verifiedAt: p.datetime().length(3).nullable(),
  },
})
export class File extends FileSchema.class {}
FileSchema.setClass(File)
