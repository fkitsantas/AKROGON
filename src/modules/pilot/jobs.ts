import 'server-only'
import { setTimeout } from 'node:timers/promises'
import type { Handlers } from '../../platform/jobs'
import { record } from './service'

// Pilot job kinds, used by the tests of the jobs table. Replaced with the real kinds as modules need them.
const ms = (payload: Record<string, unknown>) => Math.min(Number(payload.ms) || 0, 5000) // a job must not outlast a tick's budget by much
/**
 * Handlers of the pilot job kinds. For tests of the jobs table only.
 */
export const pilotHandlers: Handlers = {
  // Leaves one event per run, so a job that ran twice shows twice.
  'pilot.note': { repeatable: true, run: async ({ id, attempt }) => { await record('job-note', { id, attempt }) } },
  // Waits on the first attempt only, so a job whose runner died or was overtaken finishes quickly on the second.
  'pilot.hold': { repeatable: true, run: async ({ id, payload, attempt }) => { await record('job-start', { id, attempt }); if (attempt === 1) await setTimeout(ms(payload)); await record('job-end', { id, attempt }) } },
  // The same, for a job that must not be repeated after a crash.
  'pilot.once': { repeatable: false, run: async ({ id, payload, attempt }) => { await record('job-start', { id, attempt }); await setTimeout(ms(payload)); if (payload.fail) throw Object.assign(new Error('secret detail that must not be stored'), { code: 'PILOT_ONCE' }); await record('job-end', { id, attempt }) } },
  'pilot.fail': { repeatable: true, run: async ({ id, attempt }) => { await record('job-fail', { id, attempt }); throw Object.assign(new Error('secret detail that must not be stored'), { code: 'PILOT_FAIL' }) } },
}
