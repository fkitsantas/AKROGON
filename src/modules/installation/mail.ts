import 'server-only'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { dateTimeIn } from '../../platform/zone'
import type { Handlers } from '../../platform/jobs'
import { brandForMail } from '../lodge/service'
import { lodgeZone } from '../lodge/zone'
import { Office, OfficeAssignment } from '../offices/entities'
import type { Body } from '../offices/permissions'
import { InstallationItem, InstallationMail, InstallationPlan } from './entities'
import { mailWords, type MailKind } from './mail-words'

// The emails of the Master Elect's route besides the Elect's own, all to an address the Master Elect typed, by the address and not by an account. Never a code, a token or a name typed by
// anybody; never repeated by itself (a second send is worse than none).
//  - welcome: the person arranged takes over the office on the day of the Installation. It says "from its present holder": naming the holder by styled name when they are a linked member
//    is not done: only whether the seat has a holder is read below (`holder`). Not sent when the arrangement changed since (another address) or the plan is no longer confirmed.
//  - moved: the Installation moved with its meeting; the day is read when it is sent, and an older "moved" for the same address is not sent when a newer one exists.
//  - withdrawn: the person was replaced, or the seat was left to its holder or emptied, after the list was confirmed. Sent only while the item no longer carries that address (it is
//    read by the old address and the old revision, which is why it is checked before the others).
//  - cancelled: KEPT when a confirmed plan is cancelled. A person who was told they take over must be told it is off, and nobody else knows: the notice in the app reaches only those with an account.
// The state is read with jobStateByKey (the page shows "not sent yet").

/** The job 'installation.mail': sends one InstallationMail, but only if its item and plan still match (a stale email is never sent). Not repeatable. */
export const mailHandlers: Handlers = {
  'installation.mail': {
    repeatable: false,
    run: async ({ payload }) => {
      const em = await entityManager()
      const mail = typeof payload.mailId === 'string' ? await em.findOne(InstallationMail, { id: payload.mailId }) : null
      const item = mail && (await em.findOne(InstallationItem, { id: mail.itemId }))
      const plan = mail && (await em.findOne(InstallationPlan, { id: mail.planId }))
      if (!mail || !item || !plan) return
      const kind = mail.kind as MailKind
      const same = item.revision === mail.revision && item.email === mail.email && item.outcome === 'person'
      if (kind === 'withdrawn' ? item.email === mail.email && item.outcome === 'person' : !same) return // a stale welcome is never sent; a withdrawal only while the person is not in the list again
      if (kind === 'cancelled' ? plan.state !== 'cancelled' : kind !== 'withdrawn' && (plan.state !== 'confirmed' || !plan.effectiveAt)) return
      if (kind === 'moved' && (await em.count(InstallationMail, { itemId: item.id, kind: 'moved', revision: mail.revision, seq: { $gt: mail.seq } }))) return
      const office = await em.findOne(Office, { id: item.officeId }, { fields: ['name'] })
      const brand = await brandForMail(plan.body as Body) // the name and colour of the body the plan is of
      const lodge = brand.name ?? null
      const holder = kind === 'welcome' && (await em.count(OfficeAssignment, { officeId: item.officeId, capacity: 'holder', seat: item.seat, activeMarker: 1 })) > 0
      const words = mailWords(kind, { office: office?.name ?? 'an office', lodge, holder, when: plan.effectiveAt ? dateTimeIn(plan.effectiveAt, await lodgeZone()) : '', signIn: `https://${config().hosts[0]}/sign-in` })
      await sendMail(mail.email, words.subject, words.body, brand)
    },
  },
}
