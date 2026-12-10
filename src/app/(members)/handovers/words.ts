import { clockIn, dateTimeIn } from '../../../platform/zone'
import type { transferView } from '../../../modules/transfers/service'

// What a handover says about itself, in plain words, and who has to act: worked out from what transferView gives and from what THIS person holds.
// Nothing here is authority: it only decides what is shown first. Every service checks its own permission again.
/** What transferView returns. */
export type View = Awaited<ReturnType<typeof transferView>>
export type Approval = View['approvals'][number]
export type Me = { email: string; manage: boolean; holds: ReadonlySet<string>; adminReplace: boolean }

// Every day and time is the lodge's (the zone is in the view), the same way as on every other page.
export const day = (iso: string, zone: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: zone })
/** A date and time in the lodge's zone, for the handover's own dates. */
export const dayTime = (iso: string, zone: string) => dateTimeIn(iso, zone)

/** The four steps shown in the stepper. */
export const STEPS = ['Approval', 'Invitation', 'Acceptance', 'Handed over'] as const
// The step a handover is at (1 based); `all` when it is complete. A handover that ended without finishing has no step.
export const stepOf = (status: string): number | 'all' | null =>
  ({ draft: 1, awaiting_approval: 1, invited: 2, expired: 2, accepted: 3, completed: 'all' } as Record<string, number | 'all'>)[status] ?? null

const STATE: Record<string, string> = {
  draft: 'Not sent yet', arranged: 'Arranged for the Installation', awaiting_approval: 'Waiting for approval', invited: 'Waiting for the new holder', expired: 'Invitation expired', accepted: 'Accepted',
  completed: 'Complete', rejected: 'Refused', declined: 'Declined by the new holder', cancelled: 'Cancelled',
}
/** The state of a handover as the lists show it: 'Paused' while it is held, otherwise the state's own words. */
export const stateWord = (v: Pick<View, 'displayStatus' | 'held'>) => (v.held ? 'Paused' : (STATE[v.displayStatus] ?? v.displayStatus))
/** True when the handover has ended (completed, refused, declined or cancelled), so nothing more can be done to it. */
export const isClosed = (status: string) => ['completed', 'rejected', 'declined', 'cancelled'].includes(status)

const DECIDING = ['awaiting_approval', 'invited', 'expired', 'accepted']
/** True when the handover still waits for approvals and is not paused. */
export const deciding = (v: View) => DECIDING.includes(v.status) && !v.held
// The holder's row belongs to the person who holds the seat now. The engine refuses the starter and the new holder in some cases: it says why when it does.
/** True when this person may give this approval row (they hold the office; the new holder never may). Display only. */
export const mayDecide = (v: View, me: Me, a: Approval) => deciding(v) && !a.decision && me.holds.has(a.requiredOfficeId) && (!a.holder || v.outgoingEmail === me.email) && me.email !== v.incomingEmail
/** True when this person may give the holder's approval for a seat, as an Administrator. Display only: the engine checks it again. */
export const mayReplace = (v: View, me: Me, a: Approval) => deciding(v) && !a.decision && a.holder && me.adminReplace && me.email !== v.createdBy && me.email !== v.incomingEmail

/** Who must approve one seat, in words: 'The present Secretary, ...' or 'A Treasurer'. */
export const whoApproves = (v: View, a: Approval) => (a.holder ? `The present ${v.office.name}${v.outgoingEmail ? `, ${v.outgoingEmail}` : ''}` : /^an?\s/i.test(a.office) ? a.office : `${/^[aeiou]/i.test(a.office) ? 'An' : 'A'} ${a.office}`)

/** What a handover is waiting for, who must act, and whether that is this person. */
export type Waits = { line: string; who: string; mine: boolean }
/** What the handover waits for, in plain words, and whether it is this person's move. Display only: every action is checked again. */
export function waits(v: View, me: Me): Waits {
  const pending = v.approvals.filter((a) => !a.decision)
  const acts = pending.some((a) => mayDecide(v, me, a) || mayReplace(v, me, a))
  const names = pending.map((a) => whoApproves(v, a).replace(/^(The|An|A) /, (m) => m.toLowerCase())).join(' and ')
  const nobody = pending.some((a) => a.nobodyToDecide)
  if (v.held) return { line: 'It is paused because the website was restored from a backup. Nothing moves until someone continues it.', who: 'Someone who manages handovers', mine: me.manage }
  switch (v.status) {
    case 'arranged': return { line: `Arranged by the Master Elect for the Installation. ${v.incomingEmail} takes over ${v.effectiveAt ? `on ${dateTimeIn(v.effectiveAt, v.zone)}` : 'when the Installation meeting is on the calendar again'}. Nobody has to approve or accept, and nothing changes before then.`, who: 'Nobody has to do anything', mine: false }
    case 'draft': return { line: 'It has not been sent yet.', who: 'Someone who manages handovers sends it', mine: me.manage }
    case 'awaiting_approval':
      return { line: `Waiting for approval from ${names}.${nobody ? ` Nobody holds the office of one of them now, so an Administrator has to stand in for the holder, or the handover has to be cancelled.` : ''}`, who: names, mine: acts }
    case 'invited':
    case 'expired':
      return v.displayStatus === 'expired'
        ? { line: 'The invitation has expired. Send it again, or cancel the handover.', who: 'Someone who manages handovers', mine: me.manage }
        : { line: `Waiting for ${v.incomingEmail} to accept the invitation.`, who: 'The new holder', mine: false }
    case 'accepted':
      if (pending.length) return { line: `Accepted by ${v.incomingEmail}. Still waiting for approval from ${names}.`, who: names, mine: acts }
      // Nothing has to be done: it completes by itself at the first scheduled run (every 15 minutes) from its date. Completing it at once is an extra choice, further down.
      if (v.effectiveAt && Date.parse(v.effectiveAt) > Date.now()) return { line: `Accepted and approved. It completes by itself from ${dateTimeIn(v.effectiveAt, v.zone)}, at the first scheduled run after that.`, who: 'Nobody has to do anything', mine: false }
      return { line: `Accepted and approved. It completes by itself at the next scheduled run, about ${nextRun(v.zone)}.`, who: 'Nobody has to do anything', mine: false }
    default: return { line: '', who: '', mine: false }
  }
}

// The sentence of a handover that has ended.
export function outcome(v: View): string {
  const at = v.completedAt ? ` on ${day(v.completedAt, v.zone)}` : ''
  if (v.status === 'completed') return `The handover is complete${at}. ${v.incomingEmail} now holds the office of ${v.office.name}${v.outgoingEmail ? `, and ${v.outgoingEmail} no longer has access to it` : ''}. What the office recorded stays with the office.`
  if (v.status === 'rejected') return `The handover was refused${v.ended?.by ? ` by ${v.ended.by}` : ''}${v.ended ? ` on ${dayTime(v.ended.at, v.zone)}` : ''}. ${v.outgoingEmail ?? 'The present holder'} keeps the office, and nobody was given access.`
  if (v.status === 'declined') return `${v.incomingEmail} declined the office${v.ended ? ` on ${dayTime(v.ended.at, v.zone)}` : ''}. Nobody was given access.`
  if (v.status === 'cancelled') return `The handover was cancelled${v.ended?.by ? ` by ${v.ended.by}` : ''}${v.ended ? ` on ${dayTime(v.ended.at, v.zone)}` : ''}. The office stays as it was, and nobody was given access.`
  return ''
}

// The hosting account calls Akrogon every 15 minutes: the next call is at the next quarter of the hour, and the work follows a minute later. An estimate, said as one.
/** The approximate time of the next scheduled run, for the person to read. Scheduled work runs every 15 minutes. */
export const nextRun = (zone: string) => clockIn(new Date(Math.ceil(Date.now() / 900_000) * 900_000 + 60_000).toISOString(), zone)
