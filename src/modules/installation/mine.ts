import 'server-only'
import { entityManager } from '../../platform/db'
import { holdings, heldHere } from '../offices/guard'
import { Office } from '../offices/entities'
import { BODIES, type Body } from '../offices/permissions'
import { InstallationChair, InstallationPlan } from './entities'
import { HEAD } from './right'

/**
 * Where a person has a part in an Installation, for the menu and for Home. It shows and hides: the Master Elect holds no office right, so the menu cannot find them by a permission,
 * and this reads the chairs instead. Only about the person themself, so it needs no right; every service still decides for itself.
 *  - manage: holds installation.elect in the body (the Master, the Secretary), so sees the page.
 *  - elect: is the Elect of the head chair of the body's open plan (the Master Elect, or the First Principal Elect), who arranges the officers.
 */
export type MyPart = { body: Body; manage: boolean; elect: boolean; state: string | null; effectiveAt: string | null }
/** For the menu and Home: the person's part in the open plan of each body. Read only; it needs no right because it is about the person themself. */
export async function electWork(userId: string): Promise<MyPart[]> {
  const em = await entityManager()
  const holds = await holdings(em, userId)
  const out: MyPart[] = []
  for (const body of BODIES) {
    const manage = (await heldHere(em, holds, body)).has('installation.elect')
    const plan = await em.findOne(InstallationPlan, { body, openMarker: 1 })
    const head = plan ? await em.findOne(Office, { body, role: HEAD[body], archivedAt: null }, { fields: ['id'] }) : null
    const elect = !!plan && !!head && (await em.count(InstallationChair, { planId: plan.id, officeId: head.id, electUserId: userId })) > 0
    if (manage || elect) out.push({ body, manage, elect, state: plan?.state ?? null, effectiveAt: plan?.effectiveAt?.toISOString() ?? null })
  }
  return out
}
