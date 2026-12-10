// Server only. The file of erasures and candidate clearings that a restore must apply again. Callers (members, candidates, restore) check permission.
import 'server-only'
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, constants, fsyncSync, openSync, readFileSync, readSync, fstatSync } from 'node:fs'
import path from 'node:path'
import { shared } from './config'

// <shared>/revocations.jsonl: what a restore of an older backup must not undo (docs/research/plan-members-and-files.md, section 10). It lives outside the database and the backups, so a
// restore does not replace it. An erasure, and the clearing or deleting of a candidate (#144), write to it. One line per fact, ids and times only, never a name, an address or any other personal data:
//   {"kind":"anonymised","id":<person id>,"body":"lodge"|"chapter","at":<time>,"n":<random id of this attempt>}   the person's data was erased in that body (#134)
//   {"kind":"candidate","id":<candidate id>,"body":...,"action":"clear"|"delete","at":<time>,"n":<...>}   a candidate who was not elected or withdrew was cleared of name and address, or a candidate was deleted (#144)
//   {"kind":"withdrawn","n":<the same>}      the erasure did not commit: the line above does not count
// The file is only ever appended to, so two writers cannot lose each other's lines. Each line is synced before the call returns.
// Why this order (erasure.ts, eraseMember): the line is written as the LAST step before the commit and withdrawn if the commit fails. A line written after the commit could be lost by a
// crash between the two, and an erased person would come back after a restore; a line written first would be left by every refused attempt. A crash between the line and the commit leaves a
// line for an erasure that every check had already allowed: a restore then erases a person that an officer meant to erase. That is the one leftover, and it is harmless to a member's access.
const file = () => path.join(shared(), 'revocations.jsonl')

function append(line: object): void {
  const fd = openSync(file(), constants.O_RDWR | constants.O_APPEND | constants.O_CREAT, 0o600)
  try {
    // A torn last write leaves no newline: start a new line, so the new fact is not glued to the torn one.
    const { size } = fstatSync(fd)
    const last = Buffer.alloc(1)
    const torn = size > 0 && (readSync(fd, last, 0, 1, size - 1), last[0] !== 0x0a)
    appendFileSync(fd, `${torn ? '\n' : ''}${JSON.stringify(line)}\n`); fsyncSync(fd)
  } finally { closeSync(fd) }
}

// Returns the attempt's id, to be given to withdrawErasure if the erasure does not commit. Throws if the line cannot be written: then the erasure must not go on.
/** Records that a person's data is being erased in a body. Call it as the last step before the commit; throws if it cannot be written. */
export function recordErasure(personId: string, body: string): string {
  const n = randomUUID()
  append({ kind: 'anonymised', id: personId, body, at: new Date().toISOString(), n })
  return n
}
/** Cancels the line of an erasure that did not commit. */
export function withdrawErasure(n: string): void { append({ kind: 'withdrawn', n }) }

// For the catch around an erasure: an error at or after COMMIT does not say whether the erasure committed. The line is withdrawn only if `isErased` answers false (asked in a new short
// transaction). If it answers true, or cannot answer, the line stays: an erasure that happened must survive a restore, and a line for one that did not is the harmless leftover above.
/** Withdraws the line only if the erasure certainly did not commit. Returns whether it withdrew. */
export async function withdrawIfNotErased(n: string, isErased: () => Promise<boolean>): Promise<boolean> {
  try { if (await isErased()) return false; withdrawErasure(n); return true } catch { return false }
}

// A candidate was cleared (the name, address, proposer, seconder and meeting emptied) or deleted. Same rules as recordErasure: written as the last step before the commit, withdrawn if it fails.
/** Records that a candidate was cleared or deleted. Same order and withdrawal rules as recordErasure. */
export function recordCandidate(candidateId: string, body: string, action: 'clear' | 'delete'): string {
  const n = randomUUID()
  append({ kind: 'candidate', id: candidateId, body, action, at: new Date().toISOString(), n })
  return n
}

type Line = { kind: string; id?: string; body?: string; action?: string; n: string }
function readLines(): Line[] {
  let text: string
  try { text = readFileSync(file(), 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error }
  const lines: Line[] = []
  for (const l of text.split('\n')) {
    if (!l) continue
    try { const v = JSON.parse(l); if (v && typeof v === 'object' && typeof v.kind === 'string' && typeof v.n === 'string') lines.push(v); else throw new Error() } catch { console.warn('revocations.jsonl: a malformed line was skipped') }
  }
  const withdrawn = new Set(lines.filter((l) => l.kind === 'withdrawn').map((l) => l.n))
  return lines.filter((l) => l.kind === 'withdrawn' || !withdrawn.has(l.n))
}

// The candidates to clear or delete again after a restore, once each (a delete outranks a clear).
/** Candidates to clear or delete again after a restore. */
export function revokedCandidates(): { id: string; body: string; action: 'clear' | 'delete' }[] {
  const out = new Map<string, { id: string; body: string; action: 'clear' | 'delete' }>()
  for (const l of readLines()) {
    if (l.kind !== 'candidate' || !l.id || (l.body !== 'lodge' && l.body !== 'chapter') || (l.action !== 'clear' && l.action !== 'delete')) continue
    if (l.action === 'delete' || !out.has(l.id)) out.set(l.id, { id: l.id, body: l.body, action: l.action })
  }
  return [...out.values()]
}

// The erasures that committed (or may have): a person and a body, once each.
/** People and bodies to erase again after a restore. */
export function erasedPeople(): { id: string; body: string }[] {
  const lines = readLines()
  const kept = lines.filter((l) => l.kind === 'anonymised' && l.id)
  // A line with no body is the earlier whole-person erasure: it counts for every body (no such line exists in a real installation; the warning holds no data).
  if (kept.some((l) => l.body !== 'lodge' && l.body !== 'chapter')) console.warn('revocations.jsonl: a line without a body was read as every body')
  const pairs = kept.flatMap((l) => (l.body === 'lodge' || l.body === 'chapter' ? [{ id: l.id!, body: l.body }] : [{ id: l.id!, body: 'lodge' }, { id: l.id!, body: 'chapter' }]))
  return [...new Map(pairs.map((x) => [`${x.id}:${x.body}`, x])).values()]
}
