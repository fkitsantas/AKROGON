// Mockup controls only. The design itself is HTML and CSS; this sets a few attributes and swaps the phone preview.
(() => {
  const root = document.documentElement
  const q = new URLSearchParams(location.search)
  const S = { who: q.get('who') || 'both', view: q.get('view') || 'home', deg: q.get('deg') || 'ea', mode: q.get('mode') || 'light',
    dev: q.get('dev') || 'computer', scope: q.get('scope') || 'all', filter: 'all', blend: q.get('blend') === 'gold' ? 'gold' : 'edge', look: q.get('look') === 'original' ? 'original' : 'full' }
  const frame = q.has('frame')
  if (frame) root.setAttribute('data-frame', '')
  const narrow = matchMedia('(max-width:70rem)')
  const phone = document.getElementById('phone')

  function paint() {
    root.dataset.who = S.who; root.dataset.view = S.view; root.dataset.deg = S.deg; root.dataset.mode = S.mode
    root.dataset.dev = frame ? 'computer' : S.dev; root.dataset.blend = S.blend; root.dataset.look = S.look; root.dataset.tiles = S.look === 'original' ? 'own' : 'bw'; root.dataset.filter = S.filter
    // A member of both is "both" on a wide screen and on the sign-in; the phone switch picks Lodge, Both or Chapter.
    root.dataset.scope = S.who === 'lodge' ? 'lodge' : S.who === 'chapter' ? 'chapter' : S.view === 'signin' || !narrow.matches ? 'all' : S.scope
    document.querySelectorAll('[data-set]').forEach((b) => { const [k, v] = b.dataset.set.split(':'); b.setAttribute('aria-pressed', String(S[k] === v)) })
    document.querySelectorAll('#mswitch [data-scope]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scope === S.scope)))
    document.querySelectorAll('.chips [data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === S.filter)))
    document.getElementById('degset').hidden = S.view !== 'files' || S.who === 'chapter'
    document.querySelectorAll('[data-page]').forEach((a) => { if (a.dataset.page === S.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') })
  }
  function url() {
    const p = new URLSearchParams({ who: S.who, view: S.view, deg: S.deg, mode: S.mode, scope: S.scope, blend: S.blend, look: S.look, frame: '1' })
    return 'index.html?' + p
  }
  function sync() {
    paint()
    if (!frame) { const u = new URLSearchParams({ who: S.who, view: S.view, deg: S.deg, mode: S.mode, dev: S.dev, scope: S.scope, blend: S.blend, look: S.look }); history.replaceState(null, '', '?' + u) }
    if (!frame && S.dev === 'phone') { const want = url(); if (phone.getAttribute('src') !== want) phone.setAttribute('src', want) }
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button,a'); if (!t) return
    if (t.dataset.set) { const [k, v] = t.dataset.set.split(':'); S[k] = v; sync() }
    else if (t.closest('#mswitch') && t.dataset.scope) { S.scope = t.dataset.scope; sync(); document.querySelector('.main')?.animate?.([{ opacity: .4 }, { opacity: 1 }], { duration: 240 }) }
    else if (t.dataset.filter) { S.filter = t.dataset.filter; sync() }
    else if (t.dataset.page && ['home', 'files'].includes(t.dataset.page)) { e.preventDefault(); S.view = t.dataset.page; sync(); window.scrollTo(0, 0) }
    else if (t.tagName === 'A' && t.getAttribute('href') === '#') e.preventDefault()
    else if (t.classList.contains('tick')) { const li = t.closest('li'); li.style.transition = 'opacity .25s'; li.style.opacity = '.4'; t.setAttribute('aria-label', 'Done'); t.disabled = true }
  })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('details.mm[open]').forEach((d) => { d.open = false; d.querySelector('summary').focus() }) })
  document.addEventListener('toggle', (e) => { if (e.target.matches?.('details.mm') && e.target.open) document.querySelectorAll('details.mm[open]').forEach((d) => { if (d !== e.target) d.open = false }) }, true)
  narrow.addEventListener('change', paint)
  const bar = document.querySelector('.mockbar'); const setH = () => root.style.setProperty('--barh', bar.offsetHeight + 'px'); setH(); addEventListener('resize', setH)
  sync()
})()
