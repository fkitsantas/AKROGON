// node report.mjs: turns results/*.json into the tables between the RESULTS markers of README.md. Never invents a browser: only files that exist.
import fs from 'node:fs'
const files = fs.readdirSync('results').filter((f) => f.endsWith('.json')).sort()
const order = ['chromium', 'chrome', 'webkit', 'firefox']
const runs = files.map((f) => JSON.parse(fs.readFileSync('results/' + f, 'utf8'))).sort((a, b) => (a.meta.label.includes('SameSite') - b.meta.label.includes('SameSite')) || order.indexOf(a.meta.engine === 'chromium' && a.meta.label.startsWith('chrome') ? 'chrome' : a.meta.label.split(' ')[0]) - order.indexOf(b.meta.engine === 'chromium' && b.meta.label.startsWith('chrome') ? 'chrome' : b.meta.label.split(' ')[0]))
const esc = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 130)
const short = { held: 'held', BREACH: '**BREACH**', NAV: 'nav only', CARRIED: 'carried' }
const MODES = ['plan', 'sbonly', 'nosb', 'none']
let md = ''
md += '| Browser | Engine version | Machine | Playwright | Run |\n|---|---|---|---|---|\n'
for (const r of runs) md += `| ${r.meta.label} | ${r.meta.version} | ${r.meta.os} | ${r.meta.playwright} | ${r.meta.date.slice(0, 10)} |\n`
md += `${runs.some((r) => r.meta.label === 'firefox') ? '' : '| firefox | not run on this computer (no Firefox here); the GitHub workflow runs it | - | - | - |\n'}\n`
for (const r of runs) {
  const ids = [...new Set(r.tries.map((t) => t.id))]
  md += `### ${r.meta.label} ${r.meta.version}\n\n`
  md += '| Try | What it does | Expected under the sandbox | Plan header: result and what happened | Sandbox only | No sandbox (CSP only) | No header |\n|---|---|---|---|---|---|---|\n'
  for (const id of ids) {
    const row = Object.fromEntries(r.tries.filter((t) => t.id === id).map((t) => [t.mode, t]))
    const p = row.plan ?? row.sbonly ?? row.none
    const cell = (m) => (row[m] ? (short[row[m].result] ?? row[m].result) + (row[m].carried && row[m].result !== 'CARRIED' ? ' + name carried' : '') : 'n/a')
    const layer = row.plan?.csp?.length ? ` [CSP: ${row.plan.csp.slice(0, 2).join(', ')}]` : ''
    md += `| \`${id}\` | ${esc(p.name)} | ${esc(p.expected)} | ${row.plan ? `${cell('plan')}: ${esc(row.plan.observed)}${esc(layer)}` : 'n/a'} | ${cell('sbonly')} | ${cell('nosb')} | ${cell('none')} |\n`
  }
  const ok = r.functional.filter((f) => f.ok).length; if (!r.functional.length) { md += '\n'; }
  md += `\n**Functional rows (${r.meta.label}):** ${ok} of ${r.functional.length} passed.\n\n`
  if (r.functional.length) { md += '| Mode | Row | Result | Detail |\n|---|---|---|---|\n'; for (const f of r.functional) md += `| ${f.mode} | ${esc(f.name)} | ${f.ok ? 'pass' : '**FAIL**'} | ${esc(f.detail)} |\n`; md += '\n' }
  const far = r.tries.filter((t) => ['plan', 'sbonly'].includes(t.mode) && (['BREACH', 'NAV', 'CARRIED'].includes(t.result) || t.carried))
  md += `**Tries that got further than expected (${r.meta.label}, plan and sandbox-only headers):** ${far.length || 'none'}\n\n`
  for (const t of far) md += `- \`${t.id}\` (${t.mode}): ${t.result}. ${esc(t.observed)}${t.authorised.length ? ' Server: officer cookie on ' + t.authorised.join('; ') : ''}${t.navigations.length ? ' Server: officer cookie on navigation ' + t.navigations.join('; ') : ''}${t.tabBreach.length ? ' Members tab: ' + t.tabBreach.join('; ') : ''}${t.notes.length ? ' Notes: ' + t.notes.join(' / ') : ''}\n`
  md += '\n'
}
const readme = fs.readFileSync('README.md', 'utf8')
fs.writeFileSync('README.md', readme.replace(/<!-- RESULTS -->[\s\S]*<!-- \/RESULTS -->/, `<!-- RESULTS -->\n${md}<!-- /RESULTS -->`))
console.log('wrote tables for', runs.map((r) => r.meta.label).join(', '))
