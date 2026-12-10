// The IMAP speed prototype (docs/research/office-sections-plan.md, section 5: required before mailboxes are used for real): how fast a real mail host answers what Akrogon's
// sync asks, against the 15-second budget of one sync run (src/modules/mailbox/sync.ts). Run it from a computer on the same kind of connection as the website, or on the host.
//   IMAP_HOST=mail.example.org IMAP_USER=name@example.org IMAP_PASSWORD='...' node scripts/imap-speed.mjs
// Optional: SAMPLE=200 (how many newest messages to read headers of, 1 to 500), PREVIEWS=20 (how many previews to fetch, 0 to 50). Port 993 only, TLS always, the certificate
// always checked, the connection to the resolved public address: the same rules as the app (src/platform/imap.ts). The password is read from the environment, never from the
// command line (which other users of a shared host can see). It READS ONLY and changes nothing: no flag is set, nothing is moved or deleted.
// It prints NUMBERS and fixed words only: never a subject, an address, a folder name, a message text, the host or the user name. Paste the output into docs/pilot.
import { performance } from 'node:perf_hooks'
import { ImapFlow } from 'imapflow'
import { classify, resolvePublic } from '../src/platform/net-check.ts'

const { IMAP_HOST: host, IMAP_USER: user, IMAP_PASSWORD: password } = process.env
if (!host || !user || !password) { console.error('Usage: IMAP_HOST=... IMAP_USER=... IMAP_PASSWORD=... node scripts/imap-speed.mjs'); process.exit(2) }
const within = (name, low, high, fallback) => { const v = process.env[name] === undefined ? fallback : Number(process.env[name]); if (!Number.isInteger(v) || v < low || v > high) { console.error(`${name} must be a whole number from ${low} to ${high}`); process.exit(2) } return v }
const SAMPLE = within('SAMPLE', 1, 500, 200), PREVIEWS = within('PREVIEWS', 0, 50, 20)
const BUDGET_MS = 15_000

const ms = (t) => Math.round(performance.now() - t)
const line = (name, value, note = '') => console.log(`${name.padEnd(34)} ${String(value).padStart(8)}${note ? '  ' + note : ''}`)
const t0 = performance.now(), rss0 = process.memoryUsage().rss
let client
try {
  let t = performance.now()
  const address = await resolvePublic(host)
  line('DNS lookup (ms)', ms(t))
  client = new ImapFlow({ host: address, port: 993, secure: true, servername: host, tls: { servername: host, rejectUnauthorized: true }, auth: { user, pass: password }, logger: false, disableAutoIdle: true, disableCompression: true, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 })
  client.on('error', () => {})
  t = performance.now()
  await client.connect()
  line('connect, TLS and login (ms)', ms(t))
  const caps = client.capabilities
  const has = (c) => (caps?.has(c) ? 'yes' : 'no')
  for (const c of ['UIDPLUS', 'MOVE', 'CONDSTORE', 'QRESYNC', 'SPECIAL-USE', 'IDLE', 'COMPRESS=DEFLATE', 'SORT', 'THREAD=REFERENCES']) line(`capability ${c}`, has(c))

  t = performance.now()
  const folders = await client.list()
  line('list folders (ms)', ms(t), `${folders.length} folders`)
  const special = folders.filter((f) => f.specialUse).map((f) => f.specialUse).sort()
  line('special-use folders', special.length, special.join(' '))

  t = performance.now()
  const lock = await client.getMailboxLock('INBOX')
  try {
    const box = client.mailbox
    line('open INBOX (ms)', ms(t), `${box.exists} messages, uidNext ${box.uidNext}`)
    line('UIDVALIDITY (keep for later runs)', String(box.uidValidity))

    const from = Math.max(1, box.exists - SAMPLE + 1)
    t = performance.now()
    let count = 0, noId = 0, bytes = 0
    const text = []
    for await (const m of client.fetch(`${from}:*`, { uid: true, flags: true, envelope: true, size: true, bodyStructure: true, internalDate: true, headers: ['references'] })) {
      count++; bytes += m.size ?? 0
      if (!m.envelope?.messageId) noId++
      const part = (function find(n) { if (!n) return null; if (n.childNodes?.length) { for (const c of n.childNodes) { const f = find(c); if (f) return f } return null } return n.type?.toLowerCase() === 'text/plain' ? (n.part ?? '1') : null })(m.bodyStructure)
      if (part) text.push({ uid: m.uid, part })
    }
    const fetchMs = ms(t)
    line(`headers of ${count} newest (ms)`, fetchMs, `${count ? Math.round(fetchMs / count * 10) / 10 : 0} ms each; ${Math.round(bytes / 1024)} KB of mail described`)
    if (noId) line('messages with no Message-ID', noId)

    const take = text.slice(-PREVIEWS)
    t = performance.now()
    let got = 0, read = 0
    for (const { uid, part } of take) {
      const { content } = await client.download(String(uid), part, { uid: true, maxBytes: 4096 })
      if (content) for await (const chunk of content) read += chunk.length
      got++
    }
    const previewMs = ms(t)
    if (got) line(`${got} previews (ms)`, previewMs, `${Math.round(previewMs / got)} ms each; ${read} bytes read`)

    t = performance.now()
    let flags = 0
    for await (const m of client.fetch(`${Math.max(1, box.exists - 199)}:*`, { uid: true, flags: true })) flags += m.uid ? 1 : 0
    line(`flags of ${flags} newest (ms)`, ms(t))

    // What one sync run would manage in the 15-second budget: connect, then batches of 100 headers and a preview for each.
    if (count) {
      const perHeader = fetchMs / count, perPreview = got ? previewMs / got : 0, setup = performance.now() - t0 - fetchMs - previewMs
      const usable = BUDGET_MS - 3000 - setup // the run leaves 3 seconds before its deadline for writing
      const withPreviews = Math.max(0, Math.floor(usable / (perHeader + perPreview)))
      line('one run: messages with previews', withPreviews, `of a ${BUDGET_MS / 1000} s budget (3 batches of 100 at most)`)
      line('one run: messages, headers only', Math.max(0, Math.floor(usable / perHeader)))
    }
  } finally { lock.release() }
  t = performance.now()
  await client.logout()
  line('logout (ms)', ms(t))
  line('total (ms)', ms(t0), ms(t0) < BUDGET_MS ? 'within one run\'s budget' : 'LONGER than one run\'s budget: reduce SAMPLE or PREVIEWS')
  const mb = (n) => Math.round(n / 1048576)
  line('memory growth (MB, process)', mb(process.memoryUsage().rss - rss0), `now ${mb(process.memoryUsage().rss)} MB`)
} catch (error) {
  const code = error?.authenticationFailed ? 'LOGIN_FAILED' : classify(error)
  console.error(`FAILED: ${code}`) // a fixed word: the server's own words can hold names and banners
  client?.close()
  process.exit(1)
}
