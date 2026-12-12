import { refresh } from 'next/cache'

// What a form action returns, for every screen: `ok` is said when it worked, `error` when it did not (plain words, never a code), `id` is where a new thing is.
// A client ActionForm (_ui/ActionForm.tsx) draws it. `answering` is the one place an action turns what the service did into an answer: the service checks the
// permission itself; here a refusal is only put into words. `messages` maps the codes of that screen to words; a code that is not there is logged (its code only)
// and gets the generic answer. The page is drawn again from what is there now; after CHANGED too, so the person sees what the other person did.
// Server only: import it from a server action, never from a client component.
export type Answer = { ok?: string; error?: string; id?: string; field?: string; signIn?: boolean; unread?: number } // `field`: the box an error belongs to; `unread`: the person's new unread count, for the menu badge; `signIn`: the answer is "sign in again"
/** What an answer says for a code that the screen has no words for. It is true for every failure: nothing was changed. */
export const GENERIC = 'That could not be done. Nothing was changed. Please try again.'

/**
 * Runs `work` and returns its answer, then redraws the page. The service inside `work` checks the permission; a thrown error becomes words from `messages`
 * (or GENERIC), `after` may add a sentence for a code, and only the code is logged. A refusal never carries a code or message content to the person.
 */
export async function answering(area: string, messages: Record<string, string>, work: () => Promise<Answer>, after?: (code: string) => string): Promise<Answer> {
  try {
    const answer = await work()
    refresh()
    return answer
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as Error).message // FORBIDDEN has no code; the message is only looked up, never shown or logged
    if (!(code in messages)) console.error(`${area} failed:`, (error as { code?: string }).code ?? (error as Error).name)
    if (code === 'CHANGED') refresh()
    return { error: (messages[code] ?? GENERIC) + (after?.(code) ?? '') }
  }
}
