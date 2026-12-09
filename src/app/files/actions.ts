'use server'
import { answering, type Answer } from '../_ui/answer'
import { editFile, moveFile, removeFile } from '../../modules/files/service'
import { abortUpload, finishUpload, startUpload } from '../../modules/files/uploads'
import { isBody } from '../../modules/offices/permissions'
import { MESSAGES } from './messages'

// Each action only passes the form on: the service checks the permission and the officer's own degree, in the body it is given, so hiding a button decides nothing. The body comes from the
// form, and is checked there (a body that is not one is refused as FORBIDDEN). No redirect(). Adding a file is three actions called by the page's script (an upload is in parts and needs script): start, finish and abort; the parts themselves go to the route PUT /files/uploads/<id>/parts/<n>.
const bodyOf = (form: FormData) => { const body = form.get('body'); if (!isBody(body)) throw Object.assign(new Error('FORBIDDEN')); return body }

export async function moveFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await moveFile(bodyOf(form), form.get('id'), form.get('minRank'))
    return { ok: 'The file was moved. It takes effect for everyone at their next request.' }
  })
}
export async function editFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await editFile(bodyOf(form), form.get('id'), Object.fromEntries(form))
    return { ok: 'The file was changed.' }
  })
}
export async function removeFileAction(_: Answer, form: FormData): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    await removeFile(bodyOf(form), form.get('id'))
    return { ok: 'The file was removed, and so were its contents.' }
  })
}

// For the upload script, not a form. `id`, `partSize` and `parts` ride in the answer (the type names only `id`; the script reads the rest).
export async function startUploadAction(input: Record<string, unknown>): Promise<Answer> {
  return answering('Files', MESSAGES, async () => {
    if (!isBody(input?.body)) throw Object.assign(new Error('FORBIDDEN'))
    const started = await startUpload(input.body, input)
    return started as unknown as Answer
  })
}
export async function finishUploadAction(id: string): Promise<Answer> {
  return answering('Files', MESSAGES, async () => ({ ok: 'The file was added.', id: (await finishUpload(id)).id }))
}
export async function abortUploadAction(id: string): Promise<Answer> {
  return answering('Files', MESSAGES, async () => { await abortUpload(id); return { ok: 'The upload was cancelled.' } })
}
