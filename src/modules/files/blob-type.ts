import { BlobType, type Platform, type EntityProperty } from '@mikro-orm/core'

// MikroORM's own blob is `blob` on MySQL and MariaDB (65 535 bytes: a 3 MiB file would be refused or cut) and `bytea` on PostgreSQL.
// This asks the platform and widens only the MySQL family, so no driver is imported here.
export class MediumBlobType extends BlobType {
  override getColumnType(prop: EntityProperty, platform: Platform): string {
    const sql = platform.getBlobDeclarationSQL()
    return sql === 'blob' ? 'mediumblob' : sql
  }
}
