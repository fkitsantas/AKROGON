import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { freeBytes } from '../../platform/filestore'
import { audited } from '../audit/service'
import { InstallationSettings } from '../lodge/installation'
import { forbidden, holdings, requireHolder } from '../offices/guard'
import { ADMIN_OFFICE_ID } from '../offices/permissions'
import { DEFAULT_QUOTA } from './upload-rules'

// "Space for files" (#126, owner's decision of 10 December 2026): the most the files may take, in GB (2^30 bytes), set by the Administrator and shown with the disk's free space. Only the holder of
// the Administrator office sees or changes it: nobody else is told the figures (a member's page shows nothing about space). Errors: FORBIDDEN, CHANGED.
const GB = 2 ** 30
// Largest quota the Administrator may set, in GB.
export const MAX_QUOTA_GB = 100_000
const refuse = (code: string) => Object.assign(new Error(code), { code })

// The holder of the Administrator office, not a deputy (the Administrator office gives a deputy nothing): asked again inside the transaction, after the lock.
const holder = async (em: EntityManager, userId: string | null, lock?: LockMode.PESSIMISTIC_READ) => !!userId && (await holdings(em, userId, lock)).some((h) => h.officeId === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.open)

// The quota and the disk's free space for the Administrator's page, or null for anyone else. Needs the Administrator office as holder.
export async function filesSpaceView(): Promise<{ quotaGb: number; freeGb: number | null } | null> {
  const actor = await requireHolder(ADMIN_OFFICE_ID).catch(() => null)
  if (!actor || !(await holder(await entityManager(), actor.id))) return null
  const row = await (await entityManager()).findOne(InstallationSettings, { slot: 1 })
  const free = freeBytes()
  return { quotaGb: Number(row?.filesQuotaBytes ?? DEFAULT_QUOTA) / GB, freeGb: free === null ? null : Math.floor((free / GB) * 10) / 10 }
}

// Sets the quota in whole GB. Needs the Administrator office as holder, read again after the lock. Returns 'invalid', 'unchanged' or 'saved'; the entry holds no figure.
export async function setFilesQuota(input: unknown): Promise<'saved' | 'unchanged' | 'invalid'> {
  const actor = await requireHolder(ADMIN_OFFICE_ID)
  if (!(await holder(await entityManager(), actor.id))) throw forbidden()
  const text = typeof input === 'string' ? input.trim() : ''
  const gb = /^\d{1,6}$/.test(text) ? Number(text) : 0
  if (gb < 1 || gb > MAX_QUOTA_GB) return 'invalid'
  const now = await entityManager().then((em) => em.findOne(InstallationSettings, { slot: 1 }, { refresh: true }))
  if (Number(now?.filesQuotaBytes ?? DEFAULT_QUOTA) === gb * GB) return 'unchanged'
  try {
    return await audited(actor, async (em) => {
      if (!(await holder(em, actor.id, LockMode.PESSIMISTIC_READ))) throw forbidden()
      const row = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      if (row) Object.assign(row, { filesQuotaBytes: gb * GB, updatedAt: new Date() })
      else em.create(InstallationSettings, { slot: 1, look: 'full', filesQuotaBytes: gb * GB, updatedAt: new Date() })
      await em.flush()
      return { result: 'saved' as const, entry: { action: 'files.quota.set', recordType: 'installation_settings', recordId: '1', changes: { details: { from: null, to: 'the space for files' } } } } // no figure: an entry with no body is read by more people than may see the space
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
