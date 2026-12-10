import 'server-only'
import { listTasks, type TaskView } from './service'

// The tasks of several offices for the signed-in person (Home). Each office is read through listTasks(), which checks tasks.manage in THAT office
// itself: an office the person may not read gives nothing. One that cannot be read at all (its table is not there yet) is counted in `failed`, so the page
// never says "nothing to do" about something it could not look at.
export type OfficeTasks = { id: string; name: string; open: TaskView[]; done: TaskView[] }
/**
 * Tasks of several offices for Home. Each office is checked by listTasks(); one the person may not read is left out.
 */
export async function tasksOf(offices: { id: string; name: string }[]): Promise<{ offices: OfficeTasks[]; failed: boolean }> {
  const result: OfficeTasks[] = []
  let failed = false
  for (const o of new Map(offices.map((x) => [x.id, x])).values()) {
    try {
      const all = await listTasks(o.id)
      result.push({ id: o.id, name: o.name, open: all.filter((t) => !t.done), done: all.filter((t) => t.done) })
    } catch (error) { if ((error as Error).message !== 'FORBIDDEN') failed = true }
  }
  return { offices: result, failed }
}
