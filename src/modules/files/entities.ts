import { randomUUID } from 'node:crypto'
import { defineEntity, p } from '@mikro-orm/core'

// Tables for files kept by degree (docs/research/plan-members-and-files.md, sections 8 and 9). Services are in service.ts, uploads.ts and access.ts.
// Plain uuid columns and no foreign keys, as everywhere (a restore has no load order for them). The bytes are on disk (src/platform/filestore.ts), not in the database.
// No column refers to a member's table: who added a file is a copy of their user id, name and office. `size` is in bytes and is checked against the one limit,
// MAX_FILE_BYTES below. `delete_after` is when the sweep may unlink a removed file's bytes.
// The one size limit for a file, in bytes; also a check on `files.size` and `file_uploads.declared_size`.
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

// An upload in parts (src/modules/files/uploads.ts). Its id becomes the file's id. `reserved` is the declared size while the upload is open or finishing (it counts against the quota), else 0.
// A part row says that bytes of that part are in incoming/<id>.part and what their sha256 was when they arrived.
const FileUploadSchema = defineEntity({
  name: 'FileUpload',
  tableName: 'file_uploads',
  indexes: [{ properties: ['state', 'expiresAt'] }],
  checks: [
    { name: 'file_uploads_state', expression: "state is not null and state in ('open', 'finishing', 'done', 'aborted')" },
    { name: 'file_uploads_min_rank', expression: 'min_rank is not null and min_rank between 1 and 4' },
    { name: 'file_uploads_size', expression: `declared_size is not null and declared_size between 1 and ${MAX_FILE_BYTES}` },
  ],
  properties: {
    id: p.uuid().primary(),
    body: p.string().length(8),
    actorUserId: p.uuid(),
    minRank: p.smallint(),
    title: p.string().length(150),
    description: p.string().length(500).nullable(),
    fileName: p.string().length(100),
    declaredSize: p.bigint('number'),
    partSize: p.integer(),
    partsTotal: p.integer(),
    state: p.string().length(10),
    reserved: p.bigint('number'),
    expiresAt: p.datetime().length(3),
    updatedAt: p.datetime().length(3),
  },
})
export class FileUpload extends FileUploadSchema.class {}
FileUploadSchema.setClass(FileUpload)

// One received part of an upload: its number, size and SHA-256. The bytes are on disk, not here.
const FileUploadPartSchema = defineEntity({
  name: 'FileUploadPart',
  tableName: 'file_upload_parts',
  properties: {
    uploadId: p.uuid().primary(),
    n: p.integer().primary(),
    size: p.integer(),
    sha256: p.string().length(64).columnType('char(64)'),
  },
})
export class FileUploadPart extends FileUploadPartSchema.class {}
FileUploadPartSchema.setClass(FileUploadPart)
