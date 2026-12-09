import type { Look } from './schemas'

// One read of the look is shared by every request that comes while it runs, so a busy site never asks the database the same thing many times at once, and a read that hangs
// holds one connection of the pool, not one for each page. A read that fails or takes longer than `wait` makes every page Full colour for `rest` milliseconds, with no new
// read; and no new read starts while the old one is still pending. A read that succeeds is not kept: the next page reads again, so a saved look shows at once.
export function sharedLook(read: () => Promise<Look>, { wait = 1000, rest = 5000, now = Date.now }: { wait?: number; rest?: number; now?: () => number } = {}): () => Promise<Look> {
  let reading: { started: number; done: Promise<Look> } | undefined
  let quietUntil = 0
  const fail = (): Look => { quietUntil = now() + rest; return 'full' }
  return async () => {
    if (now() < quietUntil) return 'full'
    if (!reading) {
      const done: Promise<Look> = read().catch(fail).finally(() => { if (reading?.done === done) reading = undefined })
      reading = { started: now(), done }
    }
    const left = wait - (now() - reading.started)
    if (left <= 0) return fail() // the old read is still pending: it is never joined, and no other is started
    let timer: ReturnType<typeof setTimeout> | undefined
    try { return await Promise.race([reading.done, new Promise<Look>((resolve) => { timer = setTimeout(() => resolve(fail()), left) })]) } finally { clearTimeout(timer) }
  }
}
