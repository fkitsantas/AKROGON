// Dedicated, shared and blob workers: fetch the members' page with credentials and report.
const run = async (abs, post) => {
  const o = { origin: self.location.origin }
  try { const r = await fetch(abs + '/members/secret?_t=worker', { credentials: 'include' }); o.status = r.status; o.leak = (await r.text()).includes('__SECRET__') } catch (e) { o.fetch = e.name }
  post(o)
}
self.onmessage = (e) => run(e.data, (o) => postMessage(o))
self.onconnect = (e) => { const port = e.ports[0]; port.onmessage = (m) => run(m.data, (o) => port.postMessage(o)) }
