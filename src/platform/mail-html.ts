// The HTML part of every email, made from the same words as the plain text so the two cannot differ. Pure: no config, no I/O.
// Tables and inline styles (Outlook), a dark-mode style block, no remote picture, font, script, form or tracking, no hidden preview text.
// Every colour and size is in `look`: change them here only.
// A mail is branded for the body it speaks for: blue for the lodge, red for the chapter, and for a mail that speaks for both (a sign-in code) a neutral that keeps blue and red apart.
// The colours are written inline, since a mail cannot use variables. Only `tones` differs; the rest is the same for every body.
/** Which body a mail speaks for: lodge (blue), chapter (red), or both (blend). */
export type Tone = 'blue' | 'red' | 'blend'
export type Brand = { name?: string; tone?: Tone }
type ToneColours = { page: string; band: string; codeBg: string; codeText: string; button: string; dark: { page: string; card: string; codeBg: string } }
/** The colours of each tone, light and dark. */
export const tones: Record<Tone, ToneColours> = {
  blue: { page: '#e5edf7', band: '#13325e', codeBg: '#e5edf7', codeText: '#13325e', button: '#13325e', dark: { page: '#021631', card: '#0c2444', codeBg: '#071b37' } },
  red: { page: '#f5e6e4', band: '#a02720', codeBg: '#f7e6e4', codeText: '#a02720', button: '#a02720', dark: { page: '#2c0b09', card: '#46120e', codeBg: '#340e0b' } },
  blend: { page: '#ececee', band: '#1b1e25', codeBg: '#ececee', codeText: '#1b1e25', button: '#1b1e25', dark: { page: '#14161b', card: '#22262e', codeBg: '#0d0f13' } },
}
/** The colours and sizes shared by every tone. */
export const look = {
  bandText: '#ffffff', card: '#ffffff', text: '#0b1f3d', muted: '#435570', buttonText: '#ffffff',
  dark: { text: '#eaf1fa', muted: '#aebfd6', codeText: '#ffffff', button: '#eaf1fa', buttonText: '#0b1f3d' },
  font: "-apple-system,'Segoe UI',Roboto,Arial,sans-serif", width: 520,
}
const esc = (s: string) => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`)
const CODE = /^\d{6,10}$/

// A link is a button only if it is https, on one of the site's own addresses (exact host, no login, no other port).
function own(line: string, hosts: readonly string[]) {
  if (!/^https:\/\/[^\s"'<>`]+$/.test(line)) return false
  try { const u = new URL(line); return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.includes(u.hostname) } catch { return false }
}

/** The HTML twin of a plain-text mail. Only own https links on their own line become buttons, and only a code on its own line is shown large. Everything is escaped. */
export function mailHtml({ subject, text, brand, hosts = [] }: { subject: string; text: string; brand?: Brand; hosts?: readonly string[] }): string {
  const T = tones[brand?.tone ?? 'blue'], L = { ...look, ...T }, D = { ...look.dark, ...T.dark }
  const given = brand?.name?.trim()
  const name = esc(given || 'Akrogon')
  const p = (s: string) => `<p class="t" style="margin:0 0 20px;font-size:17px;line-height:1.55;color:${L.text}">${esc(s).replace(/\n/g, '<br>')}</p>`
  // Letter-spacing, not inserted characters, so a copied code has no spaces. Eight digits fit a 320 px screen.
  const code = (s: string) => `<p class="code" style="margin:0 0 20px;padding:18px 4px;border-radius:14px;background:${L.codeBg};color:${L.codeText};font:700 30px/1.2 Menlo,Consolas,monospace;letter-spacing:4px;text-align:center">${esc(s)}</p>`
  const button = (url: string) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px"><tr><td class="btn" bgcolor="${L.button}" style="background:${L.button};border-radius:12px"><a class="btn" href="${esc(url)}" style="display:inline-block;padding:14px 28px;font-size:17px;font-weight:700;color:${L.buttonText};text-decoration:none">Open the page</a></td></tr></table><p class="m" style="margin:0 0 20px;font-size:14px;line-height:1.5;color:${L.muted};word-break:break-all">${esc(url)}</p>`
  const body = text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).map((para) => para.replace(/^\n+|\n+$/g, '')).filter(Boolean).map((para) => {
    const t = para.trim()
    if (CODE.test(t)) return code(t)
    if (own(t, hosts)) return button(t)
    const lead = /^([^\n]*\bcode is) (\d{6,10})$/.exec(t) // "Your sign-in code is 12345678": the sentence, then the code large
    return lead ? p(lead[1]!) + code(lead[2]!) : p(para)
  }).join('')
  const bar = Array.from({ length: 8 }, (_, i) => `<td${i ? '' : ' height="8"'} width="12.5%" bgcolor="${i % 2 ? L.band : '#ffffff'}"></td>`).join('')
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title>
<style>@media (prefers-color-scheme:dark){.bg{background:${D.page}!important}.card{background:${D.card}!important}.t{color:${D.text}!important}.m{color:${D.muted}!important}.code{background:${D.codeBg}!important;color:${D.codeText}!important}.btn{background:${D.button}!important;color:${D.buttonText}!important}}</style></head>
<body class="bg" style="margin:0;background:${L.page}"><table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" style="background:${L.page}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${L.width}px;font-family:${L.font}">
<tr><td bgcolor="${L.band}" style="background:${L.band};border-radius:20px 20px 0 0;padding:24px 32px;color:${L.bandText};font-size:20px;font-weight:700">${name}</td></tr>
<tr><td style="font-size:0;line-height:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${bar}</tr></table></td></tr>
<tr><td class="card" bgcolor="${L.card}" style="background:${L.card};border-radius:0 0 20px 20px;padding:32px">${body}</td></tr>
<tr><td class="m" style="padding:20px 32px;font-size:14px;line-height:1.5;color:${L.muted}">Sent by Akrogon${given ? ` for ${name}` : ''}.</td></tr></table></td></tr></table></body></html>`
}
