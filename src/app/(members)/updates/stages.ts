// What an update says about itself, from state that is real: no input but the phase the page has seen. Plain functions, so a test needs no browser.
export type Phase = 'idle' | 'downloading' | 'restarting' | 'arrived' | 'slow'

export const stageNames = (changesDatabase: boolean) => changesDatabase ? ['Download and backup', 'Restart', 'Database changes'] as const : ['Download', 'Restart', 'Done'] as const

// `at` is the step that is under way (1-based); `all` marks every step done. `now` is what is happening, `next` what comes after it.
export function stageView(changesDatabase: boolean, version: string, phase: Phase): { at?: number; all?: boolean; now: string; next: string } {
  if (phase === 'downloading') return { at: 1, now: changesDatabase ? `Downloading Akrogon ${version} and making a checked backup. Nothing in the records has been changed.` : `Downloading Akrogon ${version} and checking its signature.`, next: 'The new version starts. The site stays open until then.' }
  if (phase === 'restarting') return { at: 2, now: `Starting Akrogon ${version}. This page moves on by itself.`, next: changesDatabase ? 'The site closes and the maintenance page offers the database changes.' : 'This page reloads and shows what is new.' }
  if (phase === 'slow') return { at: 2, now: `Akrogon ${version} has not answered yet. Reload this page in a few minutes. If it cannot run, the previous version is put back by itself.`, next: 'Nothing else needs doing now. Your records are untouched.' }
  if (phase === 'arrived') return changesDatabase ? { at: 3, now: 'The new version is running and the site is now closed. Opening the maintenance page…', next: 'Apply the database changes there. The site opens again when they are done.' }
    : { all: true, now: `Now running ${version}. Reloading this page…`, next: 'Nothing. The update is finished.' }
  return { now: '', next: '' }
}

// A download size for people: KB below a megabyte, else MB.
export const formatSize = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

// Release notes as a list when they are written as lines (a leading dash or star is dropped); blank lines vanish.
export const noteLines = (notes: string) => notes.split('\n').map((line) => line.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean)
