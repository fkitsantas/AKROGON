// The rules of how a backup reads a table, apart from the database so that tests can run them directly (no imports, no `server-only`).
const failure = (code: string) => Object.assign(new Error(code), { code })

/** Column types that hold bytes. */
export const BINARY = /^(binary|varbinary|tinyblob|blob|mediumblob|longblob|bit|bytea|geometry\w*|point|linestring|polygon)$/

// Rows per page. A page is read into memory and written as one string. No table holds bytes (files are on disk, src/platform/filestore.ts), so a table with a
// binary column is refused, until someone gives it a page size on purpose.
export const PAGE = 500

/** Rows per page for a table, or throws BINARY_NEEDS_SMALL_PAGE. */
export function pageSize(_table: string, columns: { type: string }[]): number {
  if (columns.some((column) => BINARY.test(column.type))) throw failure('BINARY_NEEDS_SMALL_PAGE')
  return PAGE
}

// Which of the columns the model says are never null (a column the model does not name is not checked: a restore refuses it anyway).
// A server may give null for a value it cannot return, and a backup must not save that as "no value".
type Property = { fieldNames?: string[]; nullable?: boolean }
/** Marks which columns the model says are never null. */
export const requiredColumns = (properties: Record<string, Property>, columns: { name: string }[]): boolean[] =>
  columns.map((column) => Object.values(properties).some((prop) => prop.fieldNames?.includes(column.name) && !prop.nullable))

/** Throws NULL_BYTES when a required column came back null. */
export function refuseNull(required: boolean[], values: (string | null)[]): void {
  if (values.some((value, i) => value === null && required[i])) throw failure('NULL_BYTES')
}
