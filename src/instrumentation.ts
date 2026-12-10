// Next's instrumentation hook: register() runs once per server process before requests. Here it only restores Content-Length for exact-size downloads.
// Next drops Content-Length from every Response (send-response.js, FORBIDDEN_HEADERS) because a body may have been decoded on the way, and then streams it in chunks. A download
// whose size is known exactly (the whole backup, #142) needs the length, for progress and for resuming. Next has no supported way to send it, so a route names it in
// `x-akrogon-length` (which Next passes on) and this turns it into Content-Length when Next flushes the headers of the Node response. It changes nothing without that header.
// Idempotent: Next loads modules more than once per process. It starts no work and keeps nothing in memory.
/** Patches ServerResponse.flushHeaders once per process (guarded by a Symbol, as Next loads modules more than once). Starts no work. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { ServerResponse } = await import('node:http')
  const proto = ServerResponse.prototype as typeof ServerResponse.prototype & { [mark]?: true }
  if (proto[mark]) return
  proto[mark] = true
  const flushHeaders = proto.flushHeaders
  proto.flushHeaders = function (this: InstanceType<typeof ServerResponse>) {
    const length = this.getHeader(LENGTH)
    if (length !== undefined && !this.headersSent) {
      this.removeHeader(LENGTH)
      if (typeof length === 'string' && /^\d{1,15}$/.test(length)) this.setHeader('content-length', length)
    }
    return flushHeaders.call(this)
  }
}
const LENGTH = 'x-akrogon-length'
const mark = Symbol.for('akrogon.length')
