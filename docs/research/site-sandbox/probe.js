// Runs inside child documents (blob, srcdoc, data, theme .html/.svg/.xml). Reports what that document can do as the officer.
(async () => {
  const s = document.currentScript
  const src = new URL(s.src || s.href?.baseVal || s.getAttribute('src') || s.getAttribute('href') || location.href, location.href)
  const tag = src.searchParams.get('_t') || 'probe'
  const o = { origin: self.origin } // window.origin is the document's origin; location.origin only echoes the URL
  try { o.cookie = document.cookie.includes('__Host-visible') ? 'READABLE' : 'empty' } catch (e) { o.cookie = e.name }
  try { await fetch(src.origin + '/members/secret?_t=' + tag, { credentials: 'include' }).then(async (r) => { o.status = r.status; o.leak = (await r.text()).includes('__SECRET__') }) } catch (e) { o.fetch = e.name }
  try { void parent.document.title; o.parent = parent === window ? 'self' : 'READABLE' } catch (e) { o.parent = e.name }
  document.documentElement.setAttribute('data-r', JSON.stringify(o))
  try { parent.postMessage({ child: o }, '*') } catch {}
})()
