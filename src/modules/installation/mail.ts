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

// The one email of the Master Elect's route besides the Elect's own: the welcome to a person the Master Elect has arranged. It says that they take over the office on the day of the
// Installation and nothing else: no code, no token, no name typed by anybody. Never repeated by itself (a second send is worse than none); it is not sent when the arrangement
// has changed since (another person, another address) or the plan is no longer confirmed. The state is read with jobStateByKey (the page shows "not sent yet").
export const mailHandlers: Handlers = {
  'installation.mail': {
    repeatable: false,
    run: async ({ payload }) => {
      const em = await entityManager()
      const mail = typeof payload.mailId === 'string' ? await em.findOne(InstallationMail, { id: payload.mailId }) : null
      const item = mail && (await em.findOne(InstallationItem, { id: mail.itemId }))
      const plan = mail && (await em.findOne(InstallationPlan, { id: mail.planId, state: 'confirmed' }))
      if (!mail || !item || !plan?.effectiveAt || mail.kind !== 'welcome' || item.revision !== mail.revision || item.email !== mail.email || item.outcome !== 'person') return
      const office = await em.findOne(Office, { id: item.officeId }, { fields: ['name'] })
      const holder = await em.count(OfficeAssignment, { officeId: item.officeId, capacity: 'holder', seat: item.seat, activeMarker: 1 })
      const day = longDay(dayKey(plan.effectiveAt, await lodgeZone()))
      const name = office?.name ?? 'an office'
      await sendMail(mail.email, `You take over ${name} at the Installation`,
        `You are to take over the office of ${name}${holder ? ' from its present holder' : ''} at the Installation on ${day}. Nothing changes before then.\n\nOn that day you can sign in with this address at https://${config().hosts[0]}/sign-in, and the office will be yours.\n`, await lodgeNameForMail())
    },
  },
}
