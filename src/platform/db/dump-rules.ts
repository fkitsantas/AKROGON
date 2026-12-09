// The rules of how a backup reads a table, apart from the database so that tests can run them directly (no imports, no `server-only`).
const failure = (code: string) => Object.assign(new Error(code), { code })

export const BINARY = /^(binary|varbinary|tinyblob|blob|mediumblob|longblob|bit|bytea|geometry\w*|point|linestring|polygon)$/

// Rows per page. A page is read into memory and written as one string, and hex doubles the size: 500 rows of 3 MiB would be 3 GB.
// file_data: 2 rows are about 12.6 MB of hex, below MAX_LINE (verify-backup.ts) for each line. A table with a binary column MUST be named
// here, so that a future table with bytes cannot quietly be paged by 500.
export const PAGE = 500
export const PAGE_BY_TABLE = new Map<string, number>([['file_data', 2]])

export function pageSize(table: string, columns: { type: string }[]): number {
  const size = PAGE_BY_TABLE.get(table)
  if (size !== undefined) return size
  if (columns.some((column) => BINARY.test(column.type))) throw failure('BINARY_NEEDS_SMALL_PAGE')
  return PAGE
}

// Which of the columns the model says are never null (a column the model does not name is not checked: a restore refuses it anyway).
// MySQL and MariaDB give null for hex() of a value longer than max_allowed_packet, and a backup must not save that as "no value".
type Property = { fieldNames?: string[]; nullable?: boolean }
export const requiredColumns = (properties: Record<string, Property>, columns: { name: string }[]): boolean[] =>
  columns.map((column) => Object.values(properties).some((prop) => prop.fieldNames?.includes(column.name) && !prop.nullable))

export function refuseNull(required: boolean[], values: (string | null)[]): void {
  if (values.some((value, i) => value === null && required[i])) throw failure('NULL_BYTES')
}

// The most bytes a file may have: its hex must fit in a result of the server (longer than max_allowed_packet is null), with 1 MiB to spare.
// Infinity (PostgreSQL) gives the ceiling. Below 2 MiB of packet nothing is accepted.
export const FILE_MAX = 3 * 2 ** 20
export function uploadLimit(packet: number): number {
  const room = Math.floor((packet - 2 ** 20) / 2)
  return room > 0 ? Math.min(FILE_MAX, room) : 0 // not a number, or too small: nothing
}
