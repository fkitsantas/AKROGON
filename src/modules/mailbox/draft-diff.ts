import type { Content } from './draft-content'

// What changed between two texts, word by word (docs/research/mailbox-approval-design.md, section 2): the approver sees what the Secretary or anyone else changed after the author
// submitted, and the author sees the same afterwards. Pure: no database. The words and the spaces between them are compared as they are; parts that stay are `same`.
export type Part = { op: 'same' | 'add' | 'del'; text: string }
export type FieldDiff = { field: 'To' | 'Copy to' | 'Subject' | 'Message' | 'Attachments'; parts: Part[] }
const TOO_BIG = 4_000_000 // words in one text times words in the other: past this the texts are shown as wholly replaced (shortcut: a longest-common-subsequence table is quadratic; upgrade to a linear-space diff if long mails matter)

// What changed between two texts, word by word, as same, added and removed parts.
export function wordDiff(before: string, after: string): Part[] {
  if (before === after) return before ? [{ op: 'same', text: before }] : []
  const a = before.match(/\s+|\S+/g) ?? [], b = after.match(/\s+|\S+/g) ?? []
  if (a.length * b.length > TOO_BIG) return [...(before ? [{ op: 'del' as const, text: before }] : []), ...(after ? [{ op: 'add' as const, text: after }] : [])]
  const w = b.length + 1
  const table = new Uint32Array((a.length + 1) * w) // table[i * w + j]: the length of the longest common run of a[i..] and b[j..]
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i * w + j] = a[i] === b[j] ? table[(i + 1) * w + j + 1]! + 1 : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!)
  const parts: Part[] = []
  const push = (op: Part['op'], text: string) => { const last = parts.at(-1); if (last?.op === op) last.text += text; else parts.push({ op, text }) }
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { push('same', a[i]!); i++; j++ }
    else if (i < a.length && (j === b.length || table[(i + 1) * w + j]! >= table[i * w + j + 1]!)) { push('del', a[i]!); i++ } // removed words come before the words that replace them
    else { push('add', b[j]!); j++ }
  }
  return parts
}

// Only the fields that differ.
export function contentDiff(before: Content, after: Content): FieldDiff[] {
  const fields: [FieldDiff['field'], string, string][] = [['To', before.to.join(', '), after.to.join(', ')], ['Copy to', before.cc.join(', '), after.cc.join(', ')], ['Subject', before.subject, after.subject], ['Message', before.body, after.body], ['Attachments', (before.files ?? []).map((f) => f.name).join(', '), (after.files ?? []).map((f) => f.name).join(', ')]]
  return fields.filter(([, x, y]) => x !== y).map(([field, x, y]) => ({ field, parts: wordDiff(x, y) }))
}
