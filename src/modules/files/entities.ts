import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'
import { MediumBlobType } from './blob-type.ts'

// Tables for files kept by degree (docs/research/plan-members-and-files.md, sections 8 and 9). Only the tables: no service, page or upload yet.
// Plain uuid columns and no foreign keys, as everywhere (a restore has no load order for them). The bytes are in their own table, never on disk.
// No column refers to a member's table: who added a file is a copy of their user id, name and office. The ceiling of 3 MiB per file is the
// check on `size`; what an upload may be on a server with a small max_allowed_packet is a limit in the service (dump-rules.ts, uploadLimit).
const FileSchema = defineEntity({
  name: 'File',
  tableName: 'files',
  indexes: [{ properties: ['body', 'minRank', 'removedAt'] }, { properties: ['createdAt'] }],
  checks: [
    { name: 'files_min_rank', expression: 'min_rank is not null and min_rank between 1 and 4' },
    { name: 'files_size', expression: 'size is not null and size between 1 and 3145728' },
    { name: 'files_body', expression: "body is not null and body in ('lodge', 'chapter')" },
  ],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    body: p.string().length(8),
    minRank: p.smallint(),
    title: p.string().length(150),
    description: p.string().length(500).nullable(),
    fileName: p.string().length(100),
    size: p.integer(),
    sha256: p.string().length(64).columnType('char(64)'),
    addedByUserId: p.uuid(),
    addedByName: p.string().length(120),
    addedByOffice: p.string().length(120),
    createdAt: p.datetime().length(3).onCreate(() => new Date()),
    removedAt: p.datetime().length(3).nullable(),
    removedByUserId: p.uuid().nullable(),
  },
})
export class File extends FileSchema.class {}
FileSchema.setClass(File)

// One row per live file. Removing a file deletes its row here and keeps the row in `files`.
const FileDataSchema = defineEntity({
  name: 'FileData',
  tableName: 'file_data',
  properties: {
    fileId: p.uuid().primary(),
    data: p.type(MediumBlobType),
  },
})
export class FileData extends FileDataSchema.class {}
FileDataSchema.setClass(FileData)
