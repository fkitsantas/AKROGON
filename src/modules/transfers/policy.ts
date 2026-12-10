import { startOfDay } from '../../platform/zone'
// The rules of a handover that need no database: the states, the policy copied onto each transfer, and what makes a transfer ready.
// Nothing here reads or writes anything, so it is tested on its own (tests/transfers-units.test.mjs).

/**
 * arranged: the Master Elect's route (route 'installation'): no invitation, no approval and no acceptance, the person was asked outside Akrogon. It completes with its Installation.
 */
export const OPEN = ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'arranged'] as const
export const CLOSED = ['completed', 'rejected', 'declined', 'cancelled'] as const
export type Status = (typeof OPEN)[number] | (typeof CLOSED)[number]
/** True while a handover is open (its status is one of OPEN). */
export const isOpen = (status: string) => (OPEN as readonly string[]).includes(status)

/**
 * Provisional until the owner confirms (docs/development-roadmap.md): the invitation lives 14 days, one send a minute, at most 6 sends (the first and 5 more).
 */
export const INVITE_DAYS = 14
export const RESEND_GAP_MS = 60_000
export const MAX_SENDS = 6
export const REASON_MAX = 200
export const NOTE_MAX = 500

/**
 * Copied onto the transfer when it starts and never read from anywhere else afterwards. `holder`: the outgoing holder's own approval (the row whose
 * required office is the transferred office). `office`: a holder of that office approves.
 */
export type Policy = { timing: 'before_invitation' | 'before_completion'; approvals: { kind: 'holder' | 'office'; officeId: string }[]; inviteDays: number }

/**
 * The holder's approval, if there is a holder, and the Master's (or the Administrator's when no office has the Master's name or it has no holder). One row per
 * office: when the Master's office is the one being handed over, the holder's row is the only one. The seat rule (cover.ts) may add the Administrator's at submission.
 */
export function policyFor(input: { officeId: string; hasOutgoing: boolean; masterOfficeId: string | null; adminOfficeId: string }): Policy {
  const approvals: Policy['approvals'] = []
  if (input.hasOutgoing) approvals.push({ kind: 'holder', officeId: input.officeId })
  const other = input.masterOfficeId ?? input.adminOfficeId
  if (other !== input.officeId) approvals.push({ kind: 'office', officeId: other })
  // Never none: a vacant seat of the very office that approves is approved by a holder of that office (or by its sole holder, who is then recorded as such).
  if (!approvals.length) approvals.push({ kind: 'office', officeId: input.officeId })
  return { timing: 'before_invitation', approvals, inviteDays: INVITE_DAYS }
}
/** Reads the policy back from the transfer's stored JSON, with a safe default for anything missing. */
export const readPolicy = (value: unknown): Policy => {
  const p = (value ?? {}) as Partial<Policy>
  return { timing: p.timing === 'before_completion' ? 'before_completion' : 'before_invitation', approvals: Array.isArray(p.approvals) ? p.approvals : [], inviteDays: typeof p.inviteDays === 'number' && p.inviteDays > 0 ? p.inviteDays : INVITE_DAYS }
}
/**
 * Where a submitted transfer goes first: asking for approval, or straight to the invitation.
 */
export const afterSubmit = (policy: Policy): 'awaiting_approval' | 'invited' => (policy.timing === 'before_invitation' && policy.approvals.length ? 'awaiting_approval' : 'invited')

/**
 * Has the day of an Installation come? The ONE place of the rule (owner's decision on Q2 of docs/research/plan-calendar-and-master-elect.md): the Installation takes effect by itself
 * at the meeting's planned end, or at the time the meeting was marked held when that was earlier. `at` is that moment as the plan and the group carry it (installation/meeting.ts keeps it
 * in step with the meeting, and clears it while the meeting is cancelled, so it never comes). The tick, "Complete all now", the Elect's button and readiness ask here.
 */
export const dateCame = (at: Date | null | undefined, now: Date): boolean => !!at && at.getTime() <= now.getTime()
/**
 * The moment an Installation takes effect, from its meeting: the planned end; the time it was marked held, when that is earlier; none while the meeting is cancelled.
 */
export const momentOf = (m: { status: string; endsAt: Date }, now: Date): Date | null => (m.status === 'cancelled' ? null : m.status === 'held' ? new Date(Math.min(m.endsAt.getTime(), now.getTime())) : m.endsAt)

/**
 * Why a transfer cannot be completed now, in plain words, or null when it can. `approvals`: the decision of each row (null while undecided).
 */
export function notReady(t: { status: string; heldAt?: Date | null; incomingUserId?: string | null; effectiveAt?: Date | null }, approvals: (string | null | undefined)[], opts: { ignoreDate: boolean; now: Date }): string | null {
  if (t.status === 'completed') return 'It is already complete.'
  if (t.status !== 'accepted' && t.status !== 'arranged') return t.status === 'invited' || t.status === 'expired' ? 'The invitation has not been accepted.' : t.status === 'draft' ? 'It has not been sent.' : t.status === 'awaiting_approval' ? 'It is waiting for approval.' : 'It has ended.'
  if (t.heldAt) return 'It was paused by a restore and has not been continued.'
  if (t.status === 'accepted' && !t.incomingUserId) return 'The invitation has not been accepted.'
  if (t.status === 'accepted' && approvals.some((a) => a !== 'approved')) return 'An approval is still missing.'
  if (!opts.ignoreDate && t.effectiveAt && !dateCame(t.effectiveAt, opts.now)) return 'Its date has not come.'
  return null
}

/**
 * The key of the job that sends send number `seq` of a transfer's invitation, so one send is never queued twice.
 */
export const inviteKey = (transferId: string, seq: number) => `transfer.invite:${transferId}:${seq}`

/** An Error with a `code` (and optional `detail`) that the screens turn into words. */
export const refuse = (code: string, detail?: unknown) => Object.assign(new Error(code), { code, ...(detail === undefined ? {} : { detail }) })
/** Accepts only a well-formed id and otherwise throws NOT_FOUND, so a bad id looks like a record that does not exist. */
export const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw refuse('NOT_FOUND')
  return value
}
/**
 * A text the person typed: trimmed, within the limit, no control characters (the history and the pages show it).
 */
export const text = (value: unknown, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === '') { if (required) throw refuse('BAD_INPUT'); return null }
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const clean = value.replace(/\r\n?/g, '\n').trim()
  if (clean.length > max || /[\p{Cc}\p{Cf}]/u.test(clean.replace(/\n/g, ' '))) throw refuse('BAD_INPUT')
  if (!clean && required) throw refuse('BAD_INPUT')
  return clean || null
}
/**
 * A planned date: an ISO date or date-time, or empty for none. A plain day (the form's date field gives 2027-03-12) begins at midnight in the LODGE's zone,
 * so a lodge in Athens or London handing over "on the 12th" does so when its own 12th starts, also on the day the clocks change.
 */
export const when = (value: unknown, zone = 'UTC'): Date | null => {
  if (value === undefined || value === null || value === '') return null
  const date = value instanceof Date ? value : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(value) ? (value.length === 10 ? startOfDay(value, zone) : new Date(value)) : null
  if (!date || Number.isNaN(date.getTime()) || date.getFullYear() < 2000 || date.getFullYear() > 2200) throw refuse('BAD_INPUT')
  return date
}
