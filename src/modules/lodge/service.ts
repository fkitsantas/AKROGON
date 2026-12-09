import 'server-only'
import { LockMode } from '@mikro-orm/core'
import { cache } from 'react'
import { changedByOther, entityManager } from '../../platform/db'
import { audited, changed } from '../audit/service'
import { openBodies, slotOf } from '../offices/bodies'
import { forbidden, heldHere, holdings, requirePermission } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { LodgeSettings } from './entities'
import { bodyName } from './identity'
import { InstallationSettings } from './installation'
import { sharedLook } from './look'
import { defaults, fields, isLook, validate, type Errors, type Values } from './schemas'
import { sharedSettings } from './shared'

export type Saved = { values: Values; version: number; updatedAt: string | null }
export type SaveResult =
  | { status: 'saved' | 'unchanged'; values: Values; version: number }
  | { status: 'invalid'; values: Values; errors: Errors }
  | { status: 'stale'; values: Values; current: Saved }

// The time zone, currency, date format and language are one for the installation (installation_settings, read by shared.ts): a body's row shows them, never keeps them.
const SHARED = ['currency', 'timezone', 'dateFormat', 'language'] as const
const SHARED_REFUSED = 'The time zone, currency, date format and language are shared by the lodge and the chapter. Only a person who holds the right to change settings in every body, such as the Administrator, can change them.'
const toValues = (row: LodgeSettings, shared: { timezone: string; currency: string; dateFormat: string; language: string }): Values => ({
  ...row, currency: shared.currency, timezone: shared.timezone, dateFormat: shared.dateFormat, language: shared.language,
  financialYearStartMonth: String(row.financialYearStartMonth), financialYearStartDay: String(row.financialYearStartDay),
})
// Version 0 means nothing has been saved yet.
const saved = (row: LodgeSettings | null, shared: Parameters<typeof toValues>[1]): Saved => row ? { values: toValues(row, shared), version: row.version, updatedAt: row.updatedAt.toISOString() } : { values: defaults, version: 0, updatedAt: null }

export async function getSettings(body: Body): Promise<Saved> {
  await requirePermission('settings.view', body)
  return saved(await (await entityManager()).findOne(LodgeSettings, { slot: slotOf(body) }), await sharedSettings())
}

// For the heading of an email, where nobody has signed in yet: no permission check, only the name, and never an error (a code must still go out).
export async function lodgeNameForMail(): Promise<string | undefined> {
  return (await bodyName('lodge')) ?? (await sharedSettings().then((s) => s.sharedName, () => null)) ?? undefined
}

// The version is the one the person saw when they opened the form. A save made on top of someone else's is refused, never merged.
export async function saveSettings(body: Body, input: Record<string, unknown>, version: number): Promise<SaveResult> {
  const actor = await requirePermission('settings.edit', body)
  const slot = slotOf(body)
  const shared = await sharedSettings()
  const current = await (await entityManager()).findOne(LodgeSettings, { slot })
  const { values, errors } = validate(input, current ? toValues(current, shared) : undefined)
  if (Object.keys(errors).length) return { status: 'invalid', values, errors }
  const stale = async (): Promise<SaveResult> => ({ status: 'stale', values, current: await getSettings(body) })
  const own = { lodgeName: values.lodgeName, lodgeNumber: values.lodgeNumber, jurisdiction: values.jurisdiction, financialYearStartMonth: Number(values.financialYearStartMonth), financialYearStartDay: Number(values.financialYearStartDay) }
  // A shared value changed by a person who may not change it refuses the whole save, with nothing written.
  const sharedChanged = SHARED.filter((f) => values[f] !== shared[f])
  const sharedRefused = (): SaveResult => ({ status: 'invalid', values, errors: Object.fromEntries(sharedChanged.map((f) => [f, SHARED_REFUSED])) })
  // Inside the transaction the offices are read with a shared lock (as mayNow does), so a person who has just lost the office does not pass on a plain read.
  const mayNow = async (em: Parameters<typeof holdings>[0], scope: 'installation' | Body, locked: boolean) => actor.kind === 'pilot-administrator' || (!!actor.id && (await heldHere(em, await holdings(em, actor.id, locked ? LockMode.PESSIMISTIC_READ : undefined), scope)).has('settings.edit'))
  const maySetShared = (em: Parameters<typeof holdings>[0], locked = false) => mayNow(em, 'installation', locked)
  if (sharedChanged.length && !(await maySetShared(await entityManager()))) return sharedRefused()

  if (current && current.version === version && !Object.keys(changed(toValues(current, shared), values, fields)).length) return { status: 'unchanged', values, version }
  try {
    const newVersion = await audited(actor, async (em) => {
      const before = await em.findOne(LodgeSettings, { slot })
      if (!(await mayNow(em, body, true))) throw forbidden() // the right of the body itself, asked again with the lock
      if ((before?.version ?? 0) !== version) throw Object.assign(new Error('STALE'), { code: 'STALE' })
      if (sharedChanged.length) {
        if (!(await maySetShared(em, true))) throw Object.assign(new Error('SHARED'), { code: 'SHARED' }) // asked again, in the transaction
        // All four are written, so that none falls back to an old copy in the lodge's row.
        const row = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE })
        const four = { currency: values.currency, timezone: values.timezone, dateFormat: values.dateFormat, language: values.language, updatedAt: new Date() }
        if (row) Object.assign(row, four)
        else em.create(InstallationSettings, { slot: 1, look: 'full', ...four })
      }
      const entry = { action: before ? 'lodge.settings.update' : 'lodge.settings.create', recordType: 'lodge_settings', recordId: String(slot), body, changes: changed(before && toValues(before, shared), values, fields) }
      if (before) {
        // The condition on the version makes this fail, and the whole change roll back, if anyone saved in between.
        const rows = await em.nativeUpdate(LodgeSettings, { slot, version }, { ...own, version: version + 1, updatedAt: new Date() })
        if (rows !== 1) throw Object.assign(new Error('STALE'), { code: 'STALE' })
      } else {
        em.create(LodgeSettings, { ...own, slot, version: 1, updatedAt: new Date() })
        await em.flush() // a first save made by two people at once fails here, on the one row allowed
      }
      return { result: version + 1, entry }
    })
    return { status: 'saved', values, version: newVersion }
  } catch (error) {
    if ((error as { code?: string }).code === 'SHARED') return sharedRefused()
    if ((error as { code?: string }).code === 'STALE' || changedByOther(error)) return stale()
    throw error
  }
}

// The look of the pages, for every page that is drawn: no permission is needed to know it, and it is never an error and never slow (look.ts). A table that is not there
// yet, a database that is down or one that is slow all give the default look. Read once per request. The reader is per copy of this module, which is all it needs to be.
const readLook = sharedLook(async () => {
  const row = await (await entityManager()).findOne(InstallationSettings, { slot: 1 })
  return isLook(row?.look) ? row.look : 'full'
})
export const currentLook = cache(readLook)

// One setting for the whole installation. Anything but the two known values is refused. The change and its history entry are written together.
// It is the whole installation's, so the person needs settings.edit in EVERY body that is open: with a lodge only that is the lodge's, with both a chapter's Secretary alone
// cannot change what the lodge sees, and the Administrator, who holds it in each, can.
export async function saveLook(input: unknown): Promise<'saved' | 'unchanged' | 'invalid'> {
  const actors = await Promise.all((await openBodies()).map((body) => requirePermission('settings.edit', body)))
  const actor = actors[0]
  if (!actor) throw forbidden()
  if (!isLook(input)) return 'invalid'
  if (((await (await entityManager()).findOne(InstallationSettings, { slot: 1 }))?.look ?? 'full') === input) return 'unchanged'
  try {
    return await audited(actor, async (em) => {
      const row = await em.findOne(InstallationSettings, { slot: 1 })
      const from = row?.look ?? 'full'
      if (row) Object.assign(row, { look: input, updatedAt: new Date() })
      else em.create(InstallationSettings, { slot: 1, look: input, updatedAt: new Date() })
      return { result: 'saved' as const, entry: { action: 'lodge.look.set', recordType: 'installation_settings', recordId: '1', changes: { look: { from, to: input } } } }
    })
  } catch (error) {
    // Two people saving the first look at once meet on the one row: the second is told, as with the settings, and nothing is half done.
    if (changedByOther(error)) throw Object.assign(new Error('CHANGED'), { code: 'CHANGED' })
    throw error
  }
}
