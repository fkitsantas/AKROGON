// The files of one body that this person may open, found by title, with the Add and Change forms for officers who may file.
// Who may see which file: listFiles returns only files at or below the person's own degree; this page renders them. Changing needs files.manage and is checked again by each action.

import { ActionForm } from '../_ui/ActionForm'
import { Members } from '../_ui/Members'
import { Empty, PageHeading, SignedOut } from '../_ui/parts'
import { filesBodies, listFiles } from '../../modules/files/access'
import { filingView } from '../../modules/files/service'
import { AddFile } from './AddFile'
import { editFileAction, moveFileAction, removeFileAction } from './actions'
import { rankName } from '../../modules/levels/ladder'
import { isBody, type Body } from '../../modules/offices/permissions'
import { currentPerson } from '../../modules/auth/session'

export const dynamic = 'force-dynamic'
const TITLE = 'Files'
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? ''
const WORDS: Record<Body, string> = { lodge: 'Lodge', chapter: 'Chapter' }
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

// The files of one body this person may open. A person who is no member, has no degree or has no files sees the same page, in the same words. Nothing here counts or names a file
// the person may not open: the service returns only what they may.
/** The files page (Server Component). `?body=`, `?q=` and `?cursor=` are in the address. */
export default async function Files({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const person = await currentPerson()
  if (!person) return <Members title={TITLE} current="/files"><PageHeading title={TITLE} /><SignedOut /></Members>
  const bodies = await filesBodies(person.id)
  const want = first(query.body), body: Body = isBody(want) && bodies.includes(want) ? want : (bodies[0] ?? 'lodge')
  const q = first(query.q).slice(0, 100), cursor = first(query.cursor)
  const list = await listFiles(body, { query: q, cursor }).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  const filing = await filingView(body) // display only: every change checks the permission and the degree again
  const nothing = !list || (list.count === 0 && !q)
  return <Members title={TITLE} current="/files">
    <PageHeading title={TITLE} lead="The files kept for your degree." />
    {bodies.length > 1 && <nav className="sheet" aria-label="Which files">{bodies.map((b) => <a key={b} className={b === body ? 'btn' : 'btn plain'} href={`/files?body=${b}`} aria-current={b === body ? 'page' : undefined}>{WORDS[b]}</a>)}</nav>}
    {filing && <details className="sheet"><summary>Add a file</summary><AddFile body={body} degrees={[1, 2, 3, 4].filter((r) => r <= filing.rank).map((r) => ({ value: r, label: rankName(body, r) }))} /></details>}
    {nothing ? <Empty>No files for you.</Empty> : <>
      <form method="get" className="sheet" role="search" action="/files">
        <input type="hidden" name="body" value={body} />
        <div className="field"><label htmlFor="f-q">Find a file by title</label><input id="f-q" name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" /></div>
        <div className="acts"><button type="submit">Search</button>{q && <a className="btn plain" href={`/files?body=${body}`}>Clear the search</a>}</div>
      </form>
      <section className="sheet" aria-label="The files">
        <p role="status" className="quiet">{list.count} {list.count === 1 ? 'file' : 'files'}{q ? ' match' : ''}.</p>
        {list.items.length === 0 ? <Empty>No file matches. Clear the search.</Empty> : [...new Set(list.items.map((f) => f.minRank))].sort((a, b) => a - b).map((rank) => <div key={rank}>
          <h2>{rankName(body, rank)} and above</h2>
          <ul className="rows">{list.items.filter((f) => f.minRank === rank).map((f) => <li key={f.id}><span><a href={`/files/${f.id}/download`}><b>{f.title}</b></a>{f.description && <span className="quiet">{f.description}</span>}</span><span className="state">{size(f.size)}</span>
          {filing && f.minRank <= filing.rank && <details>
            <summary>Change this file</summary>
            <ActionForm action={moveFileAction} label="Move">
              <input type="hidden" name="body" value={body} /><input type="hidden" name="id" value={f.id} />
              <div className="field"><label htmlFor={`m-${f.id}`}>Open to</label><select id={`m-${f.id}`} name="minRank" defaultValue={f.minRank}>{[1, 2, 3, 4].filter((r) => r <= filing.rank).map((r) => <option key={r} value={r}>{rankName(body, r)} and above</option>)}</select></div>
            </ActionForm>
            <ActionForm action={editFileAction} label="Save the title and description">
              <input type="hidden" name="body" value={body} /><input type="hidden" name="id" value={f.id} />
              <div className="field"><label htmlFor={`t-${f.id}`}>Title</label><input id={`t-${f.id}`} name="title" defaultValue={f.title} required maxLength={150} /></div>
              <div className="field"><label htmlFor={`d-${f.id}`}>Description</label><input id={`d-${f.id}`} name="description" defaultValue={f.description ?? ''} maxLength={500} /></div>
            </ActionForm>
            <ActionForm action={removeFileAction} label="Remove the file" tone="danger"><input type="hidden" name="body" value={body} /><input type="hidden" name="id" value={f.id} /></ActionForm>
          </details>}</li>)}</ul>
        </div>)}
        {list.next && <p><a className="btn plain" href={`/files?${new URLSearchParams({ body, ...(q ? { q } : {}), cursor: list.next })}`}>Older files</a></p>}
      </section>
    </>}
  </Members>
}
