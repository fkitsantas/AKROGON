// Server Actions of the files screens. Thin: each passes its input to one function of modules/files, which checks the permission and the officer's own degree.
// No redirect(). The three upload actions are called by AddFile's script; the parts themselves go to /files/uploads/<id>/parts/<n>.

'use server'
import { answering, type Answer } from '../../_ui/answer'
import { editFile, moveFile, removeFile } from '../../../modules/files/service'
import { abortUpload, finishUpload, startUpload } from '../../../modules/files/uploads'
import { isBody } from '../../../modules/offices/permissions'
import { MESSAGES } from './messages'

// Each action only passes the form on: the service checks the permission and the officer's own degree, in the body it is given, so hiding a button decides nothing. The body comes from the
// form, and is checked there (a body that is not one is refused as FORBIDDEN). No redirect(). Adding a file is three actions called by the page's script (an upload is in parts and needs script): start, finish and abort; the parts themselves go to the route PUT /files/uploads/<id>/parts/<n>.
const bodyOf = (form: FormData) => { const body = form.get('body'); if (!isBody(body)) throw Object.assign(new Error('FORBIDDEN')); return body }

/** Moves a file to another degree (files.manage, checked by moveFile; never above the officer's own degree). */
export async function moveFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await moveFile(bodyOf(form), form.get('id'), form.get('minRank'))
    return { ok: 'The file was moved. It takes effect for everyone at their next request.' }
  })
}
/** Changes a file's title and description (files.manage, checked by editFile). */
export async function editFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await editFile(bodyOf(form), form.get('id'), Object.fromEntries(form))
    return { ok: 'The file was changed.' }
  })
}
/** Removes a file and its contents (files.manage, checked by removeFile). */
export async function removeFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await removeFile(bodyOf(form), form.get('id'))
    return { ok: 'The file was removed, and so were its contents.' }
  })
}

// For the upload script, not a form. `id`, `partSize` and `parts` ride in the answer (the type names only `id`; the script reads the rest).
/** Opens an upload and returns its id, the part size and the number of parts. Called by script, not a form. */
export async function startUploadAction(input: Record<string, unknown>): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    if (!isBody(input?.body)) throw Object.assign(new Error('FORBIDDEN'))
    const started = await startUpload(input.body, input)
    return started as unknown as Answer
  })
}
/** Checks all parts have arrived and makes the file. */
export async function finishUploadAction(id: string): Promise<Answer> {
  return answering('Files', MESSAGES, async () => ({ ok: 'The file was added.', id: (await finishUpload(id)).id }))
}
/** Cancels an upload. */
export async function abortUploadAction(id: string): Promise<Answer> {
  return answering('Files', MESSAGES, async () => { await abortUpload(id); return { ok: 'The upload was cancelled.' } })
}
