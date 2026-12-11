// Which case of Rule 175 a membership is in, from its status rows (docs/research/plan-clearance.md). Pure: no database, no permission. The words are the screens' and the certificate's.
// A member (including a suspended or honorary one) gets a certificate "to that effect", and a suspension "shall be included"; a former member's states how he left and when.
export type StatusRow = { status: string; startsOn: string; endsOn?: string | null }
export type Case =
  | { kind: 'member'; suspensions: { from: string; to: string | null }[] }
  | { kind: 'former'; cause: 'resigned' | 'excluded' | 'ceased' | 'transferred_out'; leftOn: string; suspensions: { from: string; to: string | null }[] }
  | { kind: 'none'; reason: 'deceased' | 'unknown' }

const ENDED = ['resigned', 'excluded', 'ceased', 'transferred_out'] as const

// Reads a member's status history as a case: never a member, a member (with any suspensions), or a former member and why they left.
export function caseOf(rows: readonly StatusRow[]): Case {
  const current = rows.find((r) => !r.endsOn)
  if (!current) return { kind: 'none', reason: 'unknown' }
  const suspensions = rows.filter((r) => r.status === 'suspended').sort((a, b) => a.startsOn.localeCompare(b.startsOn)).map((r) => ({ from: r.startsOn, to: r.endsOn ?? null }))
  if (current.status === 'deceased') return { kind: 'none', reason: 'deceased' }
  const cause = ENDED.find((c) => c === current.status)
  if (cause) return { kind: 'former', cause, leftOn: current.startsOn, suspensions }
  return { kind: 'member', suspensions }
}
