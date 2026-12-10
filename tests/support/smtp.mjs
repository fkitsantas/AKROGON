// A small mail server for the tests: STARTTLS with a certificate made for the test, then AUTH, then it keeps what it is sent.
// The product checks the certificate like for any mail server. The tests make the app trust this one with NODE_EXTRA_CA_CERTS; the product has no option for that.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'
import { tmpFolder } from './tmp.mjs'

/** Makes a self-signed certificate for localhost with openssl, valid for two days, in a temporary folder. Needs openssl on the PATH. */
export function certificate() {
  const dir = tmpFolder('akrogon-cert-')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' })
  return { dir, file: path.join(dir, 'c.pem'), key: readFileSync(path.join(dir, 'k.pem')), cert: readFileSync(path.join(dir, 'c.pem')) }
}

/**
 * Starts the test mail server on a local port. Returns { host, port, user, password, certificate, messages, codeFor(email), hold(), release(), close() };
 * messages is everything it received, in order. Needs openssl for the certificate.
 */
export async function smtpServer({ user = 'mailer', password = 'secret-word' } = {}) {
  const pem = certificate()
  const messages = []
  // hold(): the next message is taken but not answered until release() (a slow mail server).
  let holding = false; const held = []
  const server = net.createServer((raw) => {
    let socket = raw, buffer = '', data = null, auth = null, from = '', to = []
    const send = (line) => socket.write(line + '\r\n')
    const upgraded = () => socket !== raw
    const lines = () => {
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          messages.push({ from, to, body: buffer.slice(0, end), secure: upgraded() })
          buffer = buffer.slice(end + 5); data = null; if (holding) held.push(() => send('250 queued')); else send('250 queued'); continue
        }
        const eol = buffer.indexOf('\r\n')
        if (eol < 0) return
        const line = buffer.slice(0, eol); buffer = buffer.slice(eol + 2)
        const [word = '', ...rest] = line.split(' ')
        if (auth === 'login-user') { auth = 'login-pass'; send('334 UGFzc3dvcmQ6'); continue }
        if (auth === 'login-pass') { auth = null; send(Buffer.from(line, 'base64').toString() === password ? '235 ok' : '535 no'); continue }
        switch (word.toUpperCase()) {
          case 'EHLO': case 'HELO': send('250-localhost'); if (!upgraded()) send('250-STARTTLS'); else send('250-AUTH PLAIN LOGIN'); send('250 8BITMIME'); break
          case 'STARTTLS': send('220 go ahead'); buffer = ''; raw.removeListener('data', onData); socket = new tls.TLSSocket(raw, { isServer: true, key: pem.key, cert: pem.cert }); socket.on('data', onData).on('error', () => {}); break
          case 'AUTH': {
            if (!upgraded()) { send('530 Must issue a STARTTLS command first'); break }
            if (rest[0]?.toUpperCase() === 'PLAIN') { const [, name, pass] = Buffer.from(rest[1] ?? '', 'base64').toString().split('\0'); send(name === user && pass === password ? '235 ok' : '535 no') } else { auth = 'login-user'; send('334 VXNlcm5hbWU6') }
            break
          }
          case 'MAIL': from = line.slice(10); to = []; send('250 ok'); break
          case 'RCPT': to.push(line.slice(8).replace(/[<>]/g, '').trim()); send('250 ok'); break
          case 'DATA': data = ''; send('354 end with a dot'); break
          case 'QUIT': send('221 bye'); socket.end(); break
          default: send('250 ok')
        }
      }
    }
    const onData = (chunk) => { buffer += chunk.toString('latin1'); lines() }
    raw.on('data', onData).on('error', () => {})
    send('220 localhost test mail server')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    hold: () => { holding = true }, release: () => { holding = false; held.splice(0).forEach((f) => f()) },
    port: server.address().port, host: 'localhost', user, password, certificate: pem.file, messages,
    // The newest 8-digit code sent to an address.
    codeFor: (address) => [...messages].reverse().find((m) => m.to.includes(address))?.body.match(/code is (\d{8})/)?.[1],
    sentTo: (address) => messages.filter((m) => m.to.includes(address)).length,
    close: () => { server.close(); server.closeAllConnections?.(); rmSync(pem.dir, { recursive: true, force: true }) },
  }
}
