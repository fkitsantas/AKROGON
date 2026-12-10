import 'server-only'
import { cache } from 'react'
import { LockMode } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { audited, changed } from '../audit/service'
import { requirePermission } from '../offices/guard'
import { LodgeSettings } from './entities'
import { InstallationSettings } from './installation'
import { sharedLook } from './look'
import { defaults, fields, isLook, validate, type Errors, type Values } from './schemas'

export type Saved = { values: Values; version: number; updatedAt: string | null }
export type SaveResult =
  | { status: 'saved' | 'unchanged'; values: Values; version: number }
  | { status: 'invalid'; values: Values; errors: Errors }
  | { status: 'stale'; values: Values; current: Saved }

const toValues = (row: LodgeSettings): Values => ({ ...row, financialYearStartMonth: String(row.financialYearStartMonth), financialYearStartDay: String(row.financialYearStartDay) })
// Version 0 means nothing has been saved yet.
const saved = (row: LodgeSettings | null): Saved => row ? { values: toValues(row), version: row.version, updatedAt: row.updatedAt.toISOString() } : { values: defaults, version: 0, updatedAt: null }

/** The lodge's saved settings, or the defaults at version 0 when nothing is saved yet. Permission: `settings.view`. */
export async function getSettings(): Promise<Saved> {
  await requirePermission('settings.view')
  return saved(await (await entityManager()).findOne(LodgeSettings, { slot: 1 }))
}

// For the heading of an email, where nobody has signed in yet: no permission check, only the name, and never an error (a code must still go out).
export async function lodgeNameForMail(): Promise<string | undefined> {
  try { return (await (await entityManager()).findOne(LodgeSettings, { slot: 1 }))?.lodgeName || undefined } catch { return undefined }
}

// The version is the one the person saw when they opened the form. A save made on top of someone else's is refused, never merged.
/**
 * Validates and saves the lodge's settings in one audited transaction. Permission: `settings.edit`; refuses with FORBIDDEN otherwise.
 * `version` is the one the form was opened with. Returns `invalid` (with the errors), `unchanged`, `saved` (the new version), or `stale`
 * (the current values) when someone saved first. Never merges.
 */
export async function saveSettings(input: Record<string, unknown>, version: number): Promise<SaveResult> {
  const actor = await requirePermission('settings.edit')
  const current = await (await entityManager()).findOne(LodgeSettings, { slot: 1 })
  const { values, errors } = validate(input, current ? toValues(current) : undefined)
  if (Object.keys(errors).length) return { status: 'invalid', values, errors }
  const stale = async (): Promise<SaveResult> => ({ status: 'stale', values, current: await getSettings() })
  const next = { ...values, financialYearStartMonth: Number(values.financialYearStartMonth), financialYearStartDay: Number(values.financialYearStartDay) }

  if (current && current.version === version && !Object.keys(changed(toValues(current), values, fields)).length) return { status: 'unchanged', values, version }
  try {
    const newVersion = await audited(actor, async (em) => {
      const before = await em.findOne(LodgeSettings, { slot: 1 })
      if ((before?.version ?? 0) !== version) throw Object.assign(new Error('STALE'), { code: 'STALE' })
      const entry = { action: before ? 'lodge.settings.update' : 'lodge.settings.create', recordType: 'lodge_settings', recordId: '1', changes: changed(before && toValues(before), values, fields) }
      if (before) {
        // The condition on the version makes this fail, and the whole change roll back, if anyone saved in between.
        const rows = await em.nativeUpdate(LodgeSettings, { slot: 1, version }, { ...next, version: version + 1, updatedAt: new Date() })
        if (rows !== 1) throw Object.assign(new Error('STALE'), { code: 'STALE' })
      } else {
        em.create(LodgeSettings, { ...next, slot: 1, version: 1, updatedAt: new Date() })
        await em.flush() // a first save made by two people at once fails here, on the one row allowed
      }
      return { result: version + 1, entry }
    })
    return { status: 'saved', values, version: newVersion }
  } catch (error) {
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
/** The installation's look for this request, read once per request. Permission: none, and it never fails (the default look is used instead). */
export const currentLook = cache(readLook)

/**
 * Saves the look for the whole installation, with its history entry in one transaction. Permission: `settings.edit`. Anything but the two
 * known values returns `invalid`; the same value again returns `unchanged`; `CHANGED` is thrown when saves keep clashing.
 */
export async function saveLook(input: unknown): Promise<'saved' | 'unchanged' | 'invalid'> {
  const actor = await requirePermission('settings.edit')
  if (!isLook(input)) return 'invalid'
  if (((await (await entityManager()).findOne(InstallationSettings, { slot: 1 }))?.look ?? 'full') === input) return 'unchanged'
  try {
    // A locking read, so a second saver waits and then sees the first one's look; a clash on the missing row is run again with a new snapshot.
    return await retrying(() => audited(actor, async (em) => {
      const row = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      const from = row?.look ?? 'full'
      // Someone saved the same look between the check above and here: no second history entry.
      if (from === input) throw Object.assign(new Error('UNCHANGED'), { code: 'UNCHANGED' })
      if (row) Object.assign(row, { look: input, updatedAt: new Date() })
      else em.create(InstallationSettings, { slot: 1, look: input, updatedAt: new Date() })
      return { result: 'saved' as const, entry: { action: 'lodge.look.set', recordType: 'installation_settings', recordId: '1', changes: { look: { from, to: input } } } }
    }))
  } catch (error) {
    // Two people saving at once: the second finds the look already saved, or, after three clashes, is told that someone else changed it.
    if ((error as { code?: unknown }).code === 'UNCHANGED') return 'unchanged'
    if ((error as { code?: unknown }).code === 'BUSY') throw Object.assign(new Error('CHANGED'), { code: 'CHANGED' })
    throw error
  }
}
