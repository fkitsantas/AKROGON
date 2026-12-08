// Runs the pure HTML maker and a real send, for tests/mail-html.test.mjs.
// node --experimental-strip-types --import ./ts-hooks.mjs mail-worker.mjs <html|send> <json>
const { mailHtml } = await import(new URL('../../src/platform/mail-html.ts', import.meta.url).href)
const [mode, json] = process.argv.slice(2)
const input = JSON.parse(json)
if (mode === 'html') console.log('RESULT ' + JSON.stringify(mailHtml(input)))
else {
  const { sendWith } = await import(new URL('../../src/platform/mail.ts', import.meta.url).href)
  await sendWith(input.smtp, input.to, input.subject, input.text, input.lodgeName)
  console.log('RESULT "sent"')
}
