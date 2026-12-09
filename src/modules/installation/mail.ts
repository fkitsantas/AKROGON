import 'server-only'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { dayKey, longDay } from '../../platform/zone'
import type { Handlers } from '../../platform/jobs'
import { lodgeNameForMail } from '../lodge/service'
import { lodgeZone } from '../lodge/zone'
import { Office, OfficeAssignment } from '../offices/entities'
import { InstallationItem, InstallationMail, InstallationPlan } from './entities'

// The emails of the Master Elect's route besides the Elect's own, all to an address the Master Elect typed, by the address and not by an account. Never a code, a token or a name typed by
// anybody; never repeated by itself (a second send is worse than none).
//  - welcome: the person arranged takes over the office on the day of the Installation. It says "from its present holder": naming the holder by styled name when they are a linked member
//    needs the members module, which this branch does not have (owner's call on B4; wire it where `holder` is read below when the branches meet). Not sent when the arrangement changed since (another address) or the plan is no longer confirmed.
//  - moved: the Installation moved with its meeting; the day is read when it is sent, and an older "moved" for the same address is not sent when a newer one exists.
//  - cancelled: KEPT when a confirmed plan is cancelled. A person who was told they take over must be told it is off, and nobody else knows: the notice in the app reaches only those with an account.
// The state is read with jobStateByKey (the page shows "not sent yet").
export const mailHandlers: Handlers = {
  'installation.mail': {
    repeatable: false,
    run: async ({ payload }) => {
      const em = await entityManager()
      const mail = typeof payload.mailId === 'string' ? await em.findOne(InstallationMail, { id: payload.mailId }) : null
      const item = mail && (await em.findOne(InstallationItem, { id: mail.itemId }))
      const plan = mail && (await em.findOne(InstallationPlan, { id: mail.planId }))
      if (!mail || !item || !plan || item.revision !== mail.revision || item.email !== mail.email || item.outcome !== 'person') return
      const cancelled = mail.kind === 'cancelled'
      if (cancelled ? plan.state !== 'cancelled' : plan.state !== 'confirmed' || !plan.effectiveAt || (mail.kind !== 'welcome' && mail.kind !== 'moved')) return
      if (mail.kind === 'moved' && (await em.count(InstallationMail, { itemId: item.id, kind: 'moved', revision: mail.revision, seq: { $gt: mail.seq } }))) return
      const office = await em.findOne(Office, { id: item.officeId }, { fields: ['name'] })
      const name = office?.name ?? 'an office'
      const lodge = await lodgeNameForMail()
      if (cancelled) return void (await sendMail(mail.email, `The Installation has been cancelled`, `The Installation at which you were to take over the office of ${name} has been cancelled. Nothing changes: you do not take over the office, and its present holder stays.\n`, lodge))
      const day = longDay(dayKey(plan.effectiveAt!, await lodgeZone()))
      if (mail.kind === 'moved') return void (await sendMail(mail.email, `The Installation has moved`, `The Installation at which you are to take over the office of ${name} is now on ${day}. Nothing changes before then.\n`, lodge))
      const holder = await em.count(OfficeAssignment, { officeId: item.officeId, capacity: 'holder', seat: item.seat, activeMarker: 1 })
      await sendMail(mail.email, `You take over ${name} at the Installation`,
        `You are to take over the office of ${name}${holder ? ' from its present holder' : ''} at the Installation on ${day}. Nothing changes before then.\n\nOn that day you can sign in with this address at https://${config().hosts[0]}/sign-in, and the office will be yours.\n`, lodge)
    },
  },
}
