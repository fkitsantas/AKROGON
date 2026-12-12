// Client component that adds a file by sending it in parts, so it needs script. It holds no authority: startUploadAction, the part route and finishUploadAction check the officer's right and degree.
// A resumable upload is remembered in localStorage by file name, size and date.

'use client'
import { useRef, useState } from 'react'
import type { Answer } from '../../_ui/answer'
import { abortUploadAction, finishUploadAction, startUploadAction } from './actions'

// Adding a file: a file is sent in parts of 4 MiB, two at a time, each checked by its sha256, so it needs script. Pause stops what is in flight (a part half sent is sent again); Resume goes on
// from the parts the server already has, and so does choosing the same file again after the page was closed. Every part is checked on the server again (the degree, the right to file).
// The progress is said once a part has arrived, in a polite live region, and an error is said at once.
type Started = Answer & { partSize?: number; parts?: number }
const PARTS_AT_ONCE = 2, TRIES = 3
const KEY = (body: string, f: File) => `akrogon-upload:${body}:${f.name}:${f.size}:${f.lastModified}`
const hex = async (data: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('')
const MB = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`
const WORDS: Record<string, string> = { 403: 'You may no longer add files here.', 404: 'This upload no longer exists. Start again.', 409: 'This upload has ended or is being finished. Start again.', 413: 'That part was refused as too large.', 503: 'The website is closed for an update. Try again later.', 507: 'The server has no room for this file. Nothing was added.' }

/** The add-file form for one body. `degrees` are the degrees the officer may file at. */
export function AddFile({ body, degrees }: { body: string; degrees: { value: number; label: string }[] }) {
  const [state, setState] = useState<'idle' | 'running' | 'paused' | 'finishing' | 'done'>('idle')
  const [done, setDone] = useState(0), [total, setTotal] = useState(0), [bytes, setBytes] = useState({ size: 0, part: 0 }), [message, setMessage] = useState(''), [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null), job = useRef<{ id: string; file: File; partSize: number; parts: number; have: Set<number> } | null>(null), stop = useRef<AbortController | null>(null)
  const err = useRef<HTMLParagraphElement>(null)

  const fail = (text: string) => { setError(text); setState('paused'); setTimeout(() => err.current?.focus(), 0) }

  async function send(n: number, signal: AbortSignal): Promise<string | null> {
    const j = job.current!, slice = j.file.slice(n * j.partSize, Math.min(j.file.size, (n + 1) * j.partSize)), data = await slice.arrayBuffer()
    const sha = await hex(data)
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await fetch(`/files/uploads/${j.id}/parts/${n}`, { method: 'PUT', body: data, signal, headers: { 'x-akrogon-upload': '1', 'x-part-sha256': sha, 'content-type': 'application/octet-stream' } })
        if (r.ok) return null
        if (r.status !== 400 || attempt >= TRIES) return WORDS[r.status] ?? 'A part did not arrive intact. Press Resume to try again.' // only a part that arrived damaged (400) is sent again at once
      } catch {
        if (signal.aborted) return null
        if (attempt >= TRIES) return 'The connection was lost. Press Resume to go on from where it stopped.'
      }
      await new Promise((ok) => setTimeout(ok, 800 * attempt))
    }
  }

  async function run() {
    const j = job.current!, control = new AbortController()
    stop.current = control
    setError(''); setState('running')
    const queue = Array.from({ length: j.parts }, (_, n) => n).filter((n) => !j.have.has(n))
    let problem: string | null = null
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, async () => {
      for (let n = queue.shift(); n !== undefined && !problem && !control.signal.aborted; n = queue.shift()) {
        const bad = await send(n, control.signal)
        if (control.signal.aborted && !bad) return
        if (bad) { problem = bad; control.abort(); return }
        j.have.add(n); setDone(j.have.size)
      }
    }))
    if (problem) return fail(problem)
    if (control.signal.aborted) return
    setState('finishing'); setMessage('Checking the file…')
    const answer = await finishUploadAction(j.id)
    if (answer.error) { localStorage.removeItem(KEY(body, j.file)); setState('idle'); job.current = null; setError(answer.error); setTimeout(() => err.current?.focus(), 0); return }
    localStorage.removeItem(KEY(body, j.file))
    setState('done'); setMessage('The file was added.')
    location.assign(`/files?body=${body}`)
  }

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget), file = (data.get('file') as File | null)
    if (!file || !file.size) return fail('Choose a file first.')
    setError(''); setMessage('Starting…')
    const key = KEY(body, file), known = localStorage.getItem(key)
    let id = known, parts = 0, partSize = 0, have = new Set<number>()
    if (known) { // the same file again: go on if the server still has the upload
      const r = await fetch(`/files/uploads/${known}`, { headers: { 'x-akrogon-upload': '1' } }).then((x) => (x.ok ? x.json() : null)).catch(() => null)
      if (r?.state === 'open') { parts = r.parts; partSize = r.partSize; have = new Set<number>(r.done) } else { id = null; localStorage.removeItem(key) }
    }
    if (!id) {
      const a = (await startUploadAction({ body, title: data.get('title'), description: data.get('description'), minRank: data.get('minRank'), size: file.size, fileName: file.name })) as Started
      if (a.error || !a.id) { setState('idle'); return fail(a.error ?? 'That could not be started.') }
      id = a.id; parts = a.parts!; partSize = a.partSize!
      localStorage.setItem(key, id)
    }
    job.current = { id, file, partSize, parts, have }
    setTotal(parts); setDone(have.size); setBytes({ size: file.size, part: partSize })
    await run()
  }

  const pause = () => { stop.current?.abort(); setState('paused'); setMessage('Paused. Press Resume to go on from the parts that arrived.') }
  async function cancel() {
    stop.current?.abort()
    const j = job.current
    if (j) { localStorage.removeItem(KEY(body, j.file)); await abortUploadAction(j.id) }
    job.current = null; setState('idle'); setDone(0); setTotal(0); setMessage('The upload was cancelled.'); form.current?.reset()
  }

  const busy = state !== 'idle'
  const percent = total ? Math.round((done / total) * 100) : 0, sent = Math.min(bytes.size, done * bytes.part)
  return <form ref={form} onSubmit={start} aria-describedby="add-note">
    <p id="add-note" className="quiet">A file can be a PDF, an eBook (EPUB or MOBI) or a photograph (JPEG, PNG, WebP or HEIC), up to 150 MB. It is sent in parts, so adding a file needs JavaScript.{(state === 'paused' || error) && ' If you close this page, choose the same file again to go on.'}</p>
    <div className="field"><label htmlFor="add-file">File</label><input id="add-file" name="file" type="file" required disabled={busy} accept=".pdf,.epub,.mobi,.jpg,.jpeg,.png,.webp,.heic,application/pdf,application/epub+zip,image/jpeg,image/png,image/webp,image/heic"
      onChange={(e) => { const t = form.current?.elements.namedItem('title') as HTMLInputElement | null, f = e.currentTarget.files?.[0]; if (t && f && !t.value) t.value = f.name.replace(/\.[^.]+$/, '').slice(0, 150) }} /></div>
    <div className="field"><label htmlFor="add-title">Title</label><input id="add-title" name="title" required maxLength={150} disabled={busy} /></div>
    <div className="field"><label htmlFor="add-description">Description (optional)</label><input id="add-description" name="description" maxLength={500} disabled={busy} /></div>
    <div className="field"><label htmlFor="add-rank">Open to</label><select id="add-rank" name="minRank" defaultValue={degrees[0]?.value} disabled={busy}>{degrees.map((d) => <option key={d.value} value={d.value}>{d.label} and above</option>)}</select></div>
    {total > 0 && <div className="field"><label htmlFor="add-progress">Sent</label><progress id="add-progress" max={total} value={done} /><span className="quiet sent">{percent}% ({MB(sent)} of {MB(bytes.size)})</span></div>}
    <p role="status" aria-live="polite" className="quiet">{message}</p>
    <p ref={err} role="alert" tabIndex={-1} className="state warn" hidden={!error}>{error}</p>
    <div className="acts">
      {state === 'idle' && <button type="submit">Add the file</button>}
      {state === 'running' && <button type="button" className="btn plain" onClick={pause}>Pause</button>}
      {state === 'paused' && <button type="button" onClick={() => void run()}>Resume</button>}
      {(state === 'running' || state === 'paused') && <button type="button" className="btn plain" onClick={() => void cancel()}>Cancel the upload</button>}
    </div>
  </form>
}
