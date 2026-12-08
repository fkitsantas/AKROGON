'use server'
import { cookies } from 'next/headers'
import { COOKIE, SESSION_SECONDS, startSetupSession } from '../../modules/setup/access'
import { isOpen, stage } from '../../modules/setup/service'
import { ensureSetupCode } from '../../platform/setup'

// No redirect() here (docs/security-model.md): the answer says it is done, and the page navigates. Never put a code in an answer.
export type Result = { error?: string; done?: boolean; next?: string }

// Entering the code is how a person gets the cookie, so this is the one action that cannot ask for it first. It still checks the closed rule.
export async function enterSetupCode(_: Result, form: FormData): Promise<Result> {
  if (!isOpen(await stage())) return { error: 'Setup is not available.' }
  ensureSetupCode()
  const value = startSetupSession(String(form.get('code') ?? ''))
  if (!value) return { error: 'That code is not right. Open the file setup-code.txt in the shared folder again and copy the whole line.' }
  ;(await cookies()).set(COOKIE, value, { httpOnly: true, secure: true, sameSite: 'strict', path: '/setup', maxAge: SESSION_SECONDS })
  return { done: true }
}
