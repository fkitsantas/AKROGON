// A best-effort hint, nothing more: "a notice was just written", so a live stream in THIS process checks at once instead of at its next second. It holds no data
// and nothing depends on it. Next loads modules twice and there may be several processes: the stream's own one-second check of the table is what guarantees delivery.
// The hint is delayed a little because addNotice runs before its transaction commits.
const listeners = new Set<() => void>()
export const onWake = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const wake = (): void => { setTimeout(() => listeners.forEach((l) => l()), 150).unref?.() }
