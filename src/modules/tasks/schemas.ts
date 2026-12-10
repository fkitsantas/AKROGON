// What a task may contain. Text only, and limited: the database column is the last word, but nobody should get that far.
export const TITLE_MAX = 200
export const NOTES_MAX = 2000
export const OPEN_MAX = 500 // open tasks of one office, so the list always fits on a page

// Errors are Error objects with a `code`, as in the office services: FORBIDDEN, NOT_FOUND, BAD_INPUT, ARCHIVED, TOO_MANY, UNCHANGED, CHANGED.
export const refuse = (code: string) => Object.assign(new Error(code), { code })

// An id that is not a uuid is "no such task", the same answer as an id of another office's task.
export const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw refuse('NOT_FOUND')
  return value
}

const CONTROL = /[\p{Cc}\p{Cf}]/u
/**
 * A task title, trimmed and one line, or BAD_INPUT.
 */
export function titleOf(value: unknown): string {
  const title = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!title || title.length > TITLE_MAX || CONTROL.test(title)) throw refuse('BAD_INPUT')
  return title
}
/**
 * Task notes, or null when empty; BAD_INPUT for too long or control characters.
 */
export function notesOf(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const notes = value.replace(/\r\n?/g, '\n').trim() // a line break is one character, whatever the browser sent: measured after this
  if (notes.length > NOTES_MAX) throw refuse('BAD_INPUT')
  if (CONTROL.test(notes.replace(/[\n\t]/g, ''))) throw refuse('BAD_INPUT')
  return notes || null
}
// A calendar day as the browser sends it (YYYY-MM-DD), kept as midnight UTC.
export function dueOf(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw refuse('BAD_INPUT')
  const date = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || date.getUTCFullYear() < 2000) throw refuse('BAD_INPUT')
  return date
}
