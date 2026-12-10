'use server'
import { requirePermission } from '../../../modules/offices/guard'

// The example form's action: it checks the permission itself, waits a moment, and changes nothing. Its only job is to give the buttons something to wait for.
/** The example action for the design page. Permission: `settings.edit`, checked here. Changes nothing. */
export async function demoAction(): Promise<void> {
  await requirePermission('settings.edit', 'installation')
  await new Promise((resolve) => setTimeout(resolve, 1500))
}
