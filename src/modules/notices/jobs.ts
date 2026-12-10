import 'server-only'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { sendMail } from '../../platform/mail'
import { brandForMail } from '../lodge/service'
import type { Handlers } from '../../platform/jobs'
import { User } from '../auth/entities'
import { scopeOfOffice } from '../offices/bodies'
import { Notice } from '../offices/entities'
import { noticeSubject, noticeText } from './words'

// notice.email: one email for one notice, never repeated by itself (repeatable: false): a runner that dies, or an error after the send, leaves the job
// `uncertain` and nobody sends it again. The in-app notice is the record. The text is the fixed sentence for the kind and the office's name, and a
// link to the list: never a code, a token or anything a person typed. Errors carry no message: the runner keeps only the error's code.
// A notice about an office is in that body's name and colour; one with no office, or about the Administrator office, speaks for the installation.
const bodyOfNotice = async (officeId: string | null) => {
  const scope = officeId ? await scopeOfOffice(officeId) : 'installation'
  return scope === 'installation' ? undefined : scope
}
/**
 * Job handlers for notice emails. The runner calls them; they check nothing about people because the job was queued inside the change itself.
 */
export const noticeHandlers: Handlers = {
  'notice.email': {
    repeatable: false,
    run: async ({ payload }) => {
      const em = await entityManager()
      const notice = typeof payload.noticeId === 'string' ? await em.findOne(Notice, { id: payload.noticeId }) : null
      const user = notice && (await em.findOne(User, { id: notice.userId }))
      if (!notice || !user) return
      const host = config().hosts[0]
      await sendMail(user.email, noticeSubject(notice.kind, notice.officeName).replace(/[\r\n]+/g, ' '), `${noticeText(notice.kind, notice.officeName)}\n\nSign in to read more: https://${host}/notices\n`, await brandForMail(await bodyOfNotice(notice.officeId ?? null)))
    },
  },
}
