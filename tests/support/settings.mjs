// Helpers for the settings and history tests. The form is submitted the way a browser without JavaScript does it: the page's own hidden
// fields (which name the action and carry the version) plus the typed ones, so the real action is reached through the real page.
import { auth } from './backups.mjs'

const decode = (text) => text.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

export const good = {
  lodgeName: 'Ακρογωνιαίος Λίθος', lodgeNumber: '1234', jurisdiction: 'Μεγάλη Στοά της Ελλάδος', currency: 'EUR',
  financialYearStartMonth: '4', financialYearStartDay: '1', timezone: 'Europe/Athens', dateFormat: 'dd/MM/yyyy', language: 'en-GB',
}

// The hidden fields of the form on the page, as the signed-in administrator sees it.
export async function openForm(app) {
  const html = (await app.request('GET', '/settings', auth)).text
  const own = html.split('<form').find((part) => part.includes('name="lodgeName"')) ?? '' // the page also holds the look's form
  const hidden = [...own.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?\/>/g)].map(([, name, value]) => [name, decode(value ?? '')])
  if (!hidden.some(([name]) => name.startsWith('$ACTION_REF'))) throw new Error('The form was not found. ' + app.log().slice(-500))
  return { hidden, html, version: Number(hidden.find(([name]) => name === 'version')?.[1]) }
}

export async function submit(app, form, fields, { headers = auth, origin = 'http://lodge.test', version } = {}) {
  const data = new FormData()
  for (const [name, value] of form.hidden) data.append(name, name === 'version' && version !== undefined ? String(version) : value)
  for (const [name, value] of Object.entries(fields)) data.append(name, value)
  const encoded = new Response(data)
  const response = await app.request('POST', '/settings', { ...headers, origin, 'content-type': encoded.headers.get('content-type') }, await encoded.text())
  return { ...response, message: decode(response.text.match(/<p[^>]*(?:role="(?:alert|status)"|class="say[^"]*")[^>]*>([^<]*)</)?.[1] ?? '') }
}

export const save = async (app, fields, options) => submit(app, await openForm(app), fields, options)
