import { filesSpaceView } from '../../../modules/files/quota'
import { ActionForm } from '../../_ui/ActionForm'
import { Field, Sheet } from '../../_ui/parts'
import { filesSpaceAction } from './actions'

// The Administrator's own section (nobody else is shown these figures). The service checks again.
export async function FilesSpace() {
  const view = await filesSpaceView()
  if (!view) return null
  return <Sheet title="Space for files" id="space-h">
    <p className="quiet">The most that the lodge&rsquo;s files, photos and open uploads may take together. {view.freeGb === null ? 'The free space on the disk cannot be read here.' : <>The disk has <b>{view.freeGb} GB</b> free now.</>} Backups hold every file too, so leave room for them.</p>
    <ActionForm action={filesSpaceAction} label="Save the space" working="Saving…">
      <Field label="Space for files (GB)" hint="A whole number, from 1."><input name="gb" type="number" inputMode="numeric" min={1} max={100000} step={1} defaultValue={view.quotaGb} required /></Field>
    </ActionForm>
  </Sheet>
}
