'use client'
import { useActionState, useEffect, useRef, useState } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { Dialog } from '../../_ui/Dialog'
import { Stepper } from '../../_ui/Stepper'
import { LinkButton } from '../../_ui/parts'
import { updateNow, type Result } from './actions'
import { stageNames, stageView, type Phase } from './stages'

const SLOW_MS = 120_000 // after this long without an answer the words say what to do

// One update, start to end, in one place: what will happen, the button, then (on the same page, with no reload) where it stands. Without script the form
// still posts and the page that comes back says the same. A version that changes the database asks first, in a window, because the site is then closed.
export function UpdateForm({ version, changesDatabase, running, open }: { version: string; changesDatabase: boolean; running: string; open: boolean }) {
  const [result, action, busy] = useActionState<Result, FormData>(updateNow, {})
  const [stage, setStage] = useState<'waiting' | 'arrived' | 'slow'>('waiting')
  const [seconds, setSeconds] = useState(0)
  const panel = useRef<HTMLHeadingElement>(null)
  const problem = useRef<HTMLDivElement>(null)
  const installing = !!result.installing
  const wait = busy || installing

  // The restart happens on the next request, so asking is also what starts the new version. Only while the tab is seen, every 3 seconds, to a ceiling.
  useEffect(() => {
    if (!result.installing) return
    let stop = false, timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const ask = async () => {
      if (stop) return
      if (document.visibilityState === 'visible') {
        const live = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => null)
        if (stop) return
        if (live?.version === result.installing) {
          setStage('arrived')
          timer = setTimeout(() => window.location.assign(changesDatabase ? '/maintenance' : `/updates?now=${encodeURIComponent(result.installing ?? '')}`), 2500) // the closed site's page is the next step; a visible button is beside it
          return
        }
        if (Date.now() - started > SLOW_MS) { setStage('slow'); return }
      }
      timer = setTimeout(ask, 3000)
    }
    void ask()
    return () => { stop = true; clearTimeout(timer) }
  }, [result.installing, changesDatabase])

  useEffect(() => {
    if (!wait) return
    const started = Date.now()
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => { clearInterval(tick); setSeconds(0) }
  }, [wait])
  useEffect(() => { if (wait) panel.current?.focus() }, [wait])

  const phase: Phase = stage === 'arrived' ? 'arrived' : stage === 'slow' ? 'slow' : installing ? 'restarting' : busy ? 'downloading' : 'idle'
  const view = stageView(changesDatabase, result.installing ?? version, phase)
  useEffect(() => { if (result.error) problem.current?.focus() }, [result.error])
  const form = <form action={action}>
    <input type="hidden" name="version" value={version} />
    <div className="acts"><ActionButton working={changesDatabase ? 'Making the backup…' : 'Downloading…'}>Update now</ActionButton></div>
  </form>
  return <>
    <div className="stage"><Stepper names={stageNames(changesDatabase)} at={view.at} all={view.all} line label="What happens in this update" /></div>
    <div hidden={changesDatabase ? wait : installing}>{changesDatabase
      ? <Dialog id="update" title={`Update to ${version}?`} opener={`Update to ${version}`} open={open} done={wait}>
        <p>The lodge’s site will be <strong>closed to visitors until you have applied the database changes</strong>, which usually takes a few minutes. They see a “Back soon” page. Akrogon first downloads the update and makes a checked backup, which can take a few minutes. Nothing in the records changes until you apply the changes on the maintenance page.</p>
        <details className="how quiet"><summary>You will then need the maintenance code</summary>
          <p>It is in the file <code>shared/maintenance-code.txt</code> on the hosting account. Open the File Manager in your hosting control panel to read it.</p>
        </details>
        <p className="quiet">If the new version cannot start, the previous one is put back by itself.</p>
        {form}
        <form method="dialog"><button className="plain" data-first>Not now</button></form>
      </Dialog>
      : <>{form}<p className="quiet">The site stays open. If the new version cannot start, the previous one is put back by itself.</p></>}</div>
    {wait && <div className="poll">
      <h3 tabIndex={-1} ref={panel}>{installing ? `Updating to ${result.installing}` : `Updating to ${version}`}</h3>
      {stage !== 'slow' && (stage === 'arrived' ? <progress aria-label="Update finished" value={1} max={1} /> : <progress aria-label="Update in progress" />)}
      <p role="status">{view.now}</p>
      <p className="quiet"><b>Next:</b> {view.next}</p>
      <p className="quiet" aria-hidden="true">{seconds >= 5 && `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} so far`}</p>
      {stage === 'slow' && <div className="acts"><LinkButton href="/updates">Reload this page</LinkButton></div>}
      {stage === 'arrived' && changesDatabase && <div className="acts"><LinkButton href="/maintenance">Open the maintenance page</LinkButton></div>}
      <noscript><p>Without script this page does not move on by itself. <a href={changesDatabase ? '/maintenance' : '/updates'}>{changesDatabase ? 'Open the maintenance page' : 'Reload this page'}</a> in a minute.</p></noscript>
    </div>}
    {result.error && <div className="notice bad" role="alert" tabIndex={-1} ref={problem}><p><b>Not updated.</b> Akrogon is still running {running}, and the records are untouched. {result.error}</p><p className="quiet">You can try again when that is dealt with. If it keeps happening, write to support@akrogon.org.</p></div>}
  </>
}
