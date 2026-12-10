'use server'
import { cookies, headers } from 'next/headers'
import { COOKIE, SESSION_SECONDS, findSetupCode, startSetupSession } from '../../modules/setup/access'
import { createTables, saveBodies, saveDatabase, saveEmail, type Answer } from '../../modules/setup/service'
import { isOpen, stage } from '../../modules/setup/stage'
import { behindProxy, ensureSetupCode } from '../../platform/setup'

// No redirect() here (docs/security-model.md): the answer says it is done, and the page navigates. Never put a code or a password in an answer.
export type Result = Answer

// Entering the code is how a person gets the cookie, so this is the one action that cannot ask for it first. It still checks the closed rule.
export async function enterSetupCode(_: Result, form: FormData): Promise<Result> {
  if (!isOpen(await stage())) return { error: 'Setup is not available.' }
  ensureSetupCode()
  const code = findSetupCode(String(form.get('code') ?? ''))
  if (!code) return { error: 'That is not a whole setup code. A setup code is 32 characters long, only the numbers 0 to 9 and the letters a to f. It is the only line in the file setup-code.txt in the shared folder: copy that line.', field: 'code' }
  const value = startSetupSession(code)
  if (!value) return { error: 'That code is not right. Open the file setup-code.txt in the shared folder again and copy the whole line.' }
  ;(await cookies()).set(COOKIE, value, { httpOnly: true, secure: true, sameSite: 'strict', path: '/setup', maxAge: SESSION_SECONDS })
  return { done: true }
}

// Every other action asks the service, and the service asks for the code and the stage itself.
/** Step 3: tries and saves the database details. The service checks the setup cookie and the stage. */
export async function saveDatabaseStep(_: Result, form: FormData): Promise<Result> {
  const h = await headers()
  return saveDatabase(form, h.get('host'), h.get('x-forwarded-host'), behindProxy(h))
}
/** Step 4: makes the tables. The service checks the setup cookie and the stage. */
export async function createTablesStep(): Promise<Result> {
  return createTables()
}
/** Step 6: saves the mail account. The service checks the setup cookie and the stage. */
export async function saveEmailStep(_: Result, form: FormData): Promise<Result> {
  return saveEmail(form)
}
/** Step 5: saves what the installation runs (lodge, chapter or both). The service checks the setup cookie and the stage. */
export async function saveBodiesStep(_: Result, form: FormData): Promise<Result> {
  return saveBodies(form)
}
