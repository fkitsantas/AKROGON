import { listTransfers, transferView } from '../../../modules/transfers/service'
import { whoAmI } from '../handovers/me'
import { isClosed, mayDecide, mayReplace } from '../handovers/words'

// What a person can DO about handovers right now, worked out from the handovers themselves and not from notices: an approval that waits for them, and a
// checklist they may tick. `reach`: the handovers they may open, with their state, so that a notice about one that is over or not theirs gets no link.
// Display only: every service checks its own permission again. A part that cannot be read gives `failed`, never "nothing to do".
export type Work = { decisions: { id: string; office: string }[]; checklists: { id: string; office: string; open: number }[]; reach: Map<string, string>; failed: boolean }
const MAX = 12 // each handover is read once; a lodge has a few open at a time

/**
 * The handovers that wait for this person: approvals they may give and checklists they may tick. Reads at most `MAX` handovers. Read only.
 * A person with no handover rights gets an empty result, not a failure. Permission: each service checks its own.
 */
export async function handoverWork(person: { id: string; email: string }): Promise<Work> {
  const none: Work = { decisions: [], checklists: [], reach: new Map(), failed: false }
  let rows: Awaited<ReturnType<typeof listTransfers>>
  try { rows = await listTransfers('lodge') } catch (error) { return (error as Error).message === 'FORBIDDEN' ? none : { ...none, failed: true } } // a person with no handover rights has none to act on
  const me = await whoAmI(person)
  const out: Work = { ...none, reach: new Map(rows.map((r) => [r.id, r.status])) }
  for (const r of rows.slice(0, MAX)) {
    if (r.status === 'draft' && !me.manage) continue
    try {
      const v = await transferView(r.id)
      const closed = isClosed(v.status)
      if (!closed && v.approvals.some((a) => mayDecide(v, me, a) || mayReplace(v, me, a))) out.decisions.push({ id: v.id, office: v.office.name })
      const canTick = me.manage || (!closed && v.outgoingEmail === me.email) || (v.status === 'completed' && v.incomingEmail === me.email)
      if (canTick && v.openRequired > 0 && v.status !== 'draft' && v.status !== 'cancelled' && v.status !== 'rejected' && v.status !== 'declined') out.checklists.push({ id: v.id, office: v.office.name, open: v.openRequired })
    } catch { out.failed = true }
  }
  return out
}

// One rule for "may this notice link to its handover": the person can open it (it is in `reach`) and it is not over. Home and the notices page both ask it.
/** True when the handover `id` may be linked from a notice: the person can open it and it is not over. Display only. */
export const linkable = (work: Work, id: string | null): boolean => { const status = id ? work.reach.get(id) : undefined; return !!status && !['completed', 'rejected', 'declined', 'cancelled'].includes(status) }
