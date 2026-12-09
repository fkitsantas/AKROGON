// The HTML part of every email (issue 76): made from the same words as the plain text, escaped, nothing remote, and sent beside the text.
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { smtpServer } from './support/smtp.mjs'
import { tmpFolder } from './support/tmp.mjs'

const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
const worker = new URL('support/mail-worker.mjs', import.meta.url).pathname
const parse = (out) => JSON.parse(out.match(/^RESULT (.*)$/m)[1])
const html = (input) => {
  const done = spawnSync(process.execPath, [...flags, worker, 'html', JSON.stringify(input)], { env: { PATH: process.env.PATH }, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return parse(done.stdout)
}
const hosts = ['site.example']
const code = (n = '12345678') => `Your sign-in code is ${n}\n\nIt works once, for 10 minutes.\n`

test('every value is escaped, including quotes, and nothing in a lodge name or the text becomes markup', () => {
  const evil = `<script>alert("x")</script> 'Lodge' & Co`
  const out = html({ subject: evil, text: `Hello <b>${evil}</b>\n`, brand: { name: evil }, hosts })
  assert.ok(!out.includes('<script') && !out.includes('<b>'))
  assert.ok(out.includes('&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62; &#39;Lodge&#39; &#38; Co'))
  assert.ok(out.includes('lang="en-GB"'))
})

test('the band says Akrogon without a lodge name', () => {
  assert.match(html({ subject: 's', text: 'Hi\n', hosts }), /font-weight:700">Akrogon<\/td>/)
  assert.match(html({ subject: 's', text: 'Hi\n', brand: { name: '  ' }, hosts }), /font-weight:700">Akrogon<\/td>/)
})

test('a sign-in code is shown large with no inserted characters, paragraphs follow blank lines', () => {
  const out = html({ subject: 's', text: code(), hosts })
  assert.match(out, /class="code"[^>]*letter-spacing:4px[^>]*>12345678<\/p>/)
  assert.match(out, />Your sign-in code is<\/p>/)
  assert.match(out, />It works once, for 10 minutes\.<\/p>/)
  assert.match(html({ subject: 's', text: '12345678\n', hosts }), /class="code"[^>]*>12345678<\/p>/)
})

test('a link on the site becomes a button with the address written out; every other address stays plain text', () => {
  const own = html({ subject: 's', text: 'Open:\n\nhttps://site.example/sign-in?x=1&y=2\n', hosts })
  assert.match(own, /<a class="btn" href="https:\/\/site\.example\/sign-in\?x=1&#38;y=2"/)
  assert.match(own, /word-break:break-all">https:\/\/site\.example\/sign-in\?x=1&#38;y=2<\/p>/)
  for (const bad of ['https://site.example/"x', 'https://site.example.evil.test/', 'https://evil.test/https://site.example/', 'https://site.example@evil.test/', 'https://user@site.example/', 'https://site.example:8443/', 'http://site.example/', 'javascript:alert(1)', 'https://site.example/a b']) {
    const out = html({ subject: 's', text: `x\n\n${bad}\n`, hosts })
    assert.ok(!out.includes('<a '), `${bad} must not be a link`)
  }
  assert.ok(!html({ subject: 's', text: 'x\n\nhttps://site.example/\n', hosts: [] }).includes('<a '), 'no config, no button')
})

test('no outside resource, script, form or hidden text', () => {
  const out = html({ subject: 's', text: `${code()}\nhttps://site.example/x\n`, brand: { name: 'Hollow Oak' }, hosts })
  for (const banned of [/<img/i, /<script/i, /<form/i, /<link/i, /<iframe/i, /@import/i, /url\(/i, /@font-face/i, /display:\s*none/i, /<input/i]) assert.ok(!banned.test(out), String(banned))
  assert.deepEqual([...out.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]), ['https://site.example/x'])
  assert.ok(/prefers-color-scheme:dark/.test(out) && /max-width:520px/.test(out))
})

test('a really sent message has the plain text byte for byte and an HTML part', async () => {
  const smtp = await smtpServer(), dir = tmpFolder('akrogon-mail-')
  try {
    const hex = (c) => c.repeat(64)
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ pilotSecret: hex('a'), tickSecret: hex('b'), hosts, database: { server: 'mariadb', url: 'x' } }), { mode: 0o600 })
    const text = code('87654321')
    const input = { smtp: { host: smtp.host, port: smtp.port, user: 'mailer', password: 'secret-word', from: 'lodge@site.example' }, to: 'a@example.org', subject: 'Your Akrogon sign-in code', text, brand: { name: 'Hollow Oak Lodge' } }
    const send = (input) => new Promise((resolve, reject) => execFile(process.execPath, [...flags, worker, 'send', JSON.stringify(input)], { env: { PATH: process.env.PATH, AKROGON_SHARED: dir, NODE_EXTRA_CA_CERTS: smtp.certificate } }, (e, o, s) => e ? reject(new Error(s)) : resolve(o)))
    assert.equal(parse(await send(input)), 'sent')
    const body = smtp.messages.at(-1).body
    assert.match(body, /multipart\/alternative/)
    assert.match(body, /Content-Type: text\/plain[^\r]*\r\n(?:[^\r]+\r\n)*\r\nYour sign-in code is 87654321\r\n\r\nIt works once, for 10 minutes\.\r\n/)
    assert.match(body, /Content-Type: text\/html/)
    assert.equal(smtp.codeFor('a@example.org'), '87654321')
    // Who it appears to come from: the lodge, else Akrogon, else what the settings file says. A name cannot add a header.
    const from = async (lodgeName, address = 'lodge@site.example') => { await send({ ...input, brand: { name: lodgeName }, smtp: { ...input.smtp, from: address } }); const head = smtp.messages.at(-1).body.split('\r\n\r\n')[0]; assert.doesNotMatch(head, /^Bcc:/im); return head.match(/^From: (.*)$/m)[1].trim() }
    assert.match(body, /^From: "?Hollow Oak Lodge"? <lodge@site\.example>\r$/m)
    assert.match(await from(undefined), /^"?Akrogon"? <lodge@site\.example>$/)
    assert.match(await from('Hollow Oak', 'The Secretary <lodge@site.example>'), /^"?The Secretary"? <lodge@site\.example>$/)
    assert.match(await from('Oak\r\nBcc: b@example.org'), /<lodge@site\.example>$/)
    assert.match(await from('Oak, "No. 1" <x@evil.test>'), /<lodge@site\.example>$/)
  } finally { smtp.close(); rmSync(dir, { recursive: true, force: true }) }
})
