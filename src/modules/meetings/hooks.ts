import type { EntityManager } from '@mikro-orm/core'
import type { Entry } from '../audit/service'
import { applyHeldInstallation, followMeeting, type Applied } from '../installation/meeting'

// The one seam between the calendar and the Installation of the Master Elect (issue 90, step B5, issue 124). A meeting's time, kind or state changed inside the editing
// transaction (the meeting's row is already locked, before anything else: the lock order of the Installation starts with the meeting): the Installation keeps its moment in step
// there, and its history entries join the meeting's. After the commit, a meeting marked held applies a confirmed Installation at once (the owner's decision on Q2). It is a function, not a registry.
export type MeetingState = { id: string; body: string; kind: string; status: string; startsAt: Date; endsAt: Date }
export const onMeetingChanged = (em: EntityManager, before: MeetingState | null, after: MeetingState): Promise<Entry[]> => followMeeting(em, before, after)
export const afterMeetingCommitted = (before: MeetingState | null, after: MeetingState): Promise<Applied> => (after.status === 'held' && before?.status !== 'held' ? applyHeldInstallation(after.id) : Promise.resolve(null))
