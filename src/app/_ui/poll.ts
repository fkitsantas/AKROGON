// Following a job (a backup, an update, a restore) by asking a status address, not by reloading the page.
export type Status = { phase?: string; step?: number; of?: number; done?: boolean; failed?: boolean }
// Every 2 seconds, then every 10 after a minute; an update asks every 3.
export const nextDelay = (elapsedMs: number, base = 2000): number => (elapsedMs < 60_000 ? base : 10_000)
