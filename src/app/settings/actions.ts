'use server'
import { refresh } from 'next/cache'
import { saveSettings } from '../../modules/lodge/service'
import { validate, type Errors, type Values } from '../../modules/lodge/schemas'

export type State = { values: Values; version: number; errors?: Errors; message?: string; saved?: boolean; current?: Values }

export async function save(previous: State, form: FormData): Promise<State> {
  // The service checks access itself.
  const version = Number(form.get('version'))
  const input = Object.fromEntries(form)
  try {
    const result = await saveSettings(input, Number.isInteger(version) && version >= 0 ? version : -1)
    if (result.status === 'invalid') return { values: result.values, version: previous.version, errors: result.errors, message: 'Nothing was saved. Please correct the fields marked in the form.' }
    if (result.status === 'stale') return {
      values: result.values, version: result.current.version, current: result.current.values,
      message: 'Someone else changed these settings after you opened this page, so nothing was saved. What is saved now is shown below. Check your entries, then save again to replace it.',
    }
    refresh() // the list of what is left to do, above the form, is drawn again
    return { values: result.values, version: result.version, saved: true, message: result.status === 'saved' ? 'The settings were saved.' : 'Nothing was different, so nothing was changed.' }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') throw error
    console.error('Saving the settings failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { values: validate(input).values, version: previous.version, message: 'The settings could not be saved. Nothing was changed. Please try again.' }
  }
}
