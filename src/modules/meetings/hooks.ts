import type { EntityManager } from '@mikro-orm/core'

// The one seam between the calendar and the Installation of the Master Elect (issue 90, step B5). A meeting's time, kind or state changed inside the editing
// transaction: the Installation will keep its date in step here. Until then it does nothing. It is a function, not a registry: #90 replaces its body.
export type MeetingState = { id: string; body: string; kind: string; status: string; startsAt: Date; endsAt: Date }
export async function onMeetingChanged(_em: EntityManager, _before: MeetingState | null, _after: MeetingState): Promise<void> {}
