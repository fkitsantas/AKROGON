// Reading and writing member lists as CSV (#144). Used by import.ts and export.ts only; it holds no permission check and touches no database.
// A small CSV reader and writer (RFC 4180 with the habits of spreadsheets): no dependency, pure code. The reader takes the text of a file, never a path.
// Limits for one imported file; checked in import.ts before the file is read.
export const MAX_BYTES = 256 * 1024
export const MAX_ROWS = 2000

// The separator is the one that is most frequent in the first line outside quotes: comma, semicolon or tab (Excel in many countries writes a semicolon).
export function separatorOf(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? ''
  let quoted = false
  const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  for (const c of first) { if (c === '"') quoted = !quoted; else if (!quoted && c in count) count[c] = (count[c] ?? 0) + 1 }
  return [',', ';', '\t'].reduce((best, c) => ((count[c] ?? 0) > (count[best] ?? 0) ? c : best), ',')
}

// Rows of cells. A byte-order mark is dropped; a quote inside quotes is doubled; a line break inside quotes stays in the cell. Wholly empty lines are skipped.
// Throws 'BAD_FILE' when a quoted cell is never closed.
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, ''), sep = separatorOf(text)
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false, i = 0
  const end = () => { row.push(cell); cell = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = [] }
  for (; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; end() }
    else cell += c
  }
  if (quoted) throw Object.assign(new Error('BAD_FILE'), { code: 'BAD_FILE' })
  if (cell !== '' || row.length) end()
  return rows
}

// One cell of an exported file. A cell that a spreadsheet would run as a formula (it starts with = + - @, a tab or a carriage return) gets a leading apostrophe, so that it is text;
// quotes are doubled, and a cell with a separator, quote or line break is quoted.
export function cell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n;\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}
// Rows to a whole file: CRLF line ends, every cell made safe by `cell`.
export const toCsv = (rows: (string | number | null | undefined)[][]): string => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
