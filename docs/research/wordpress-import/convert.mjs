// Throwaway experiment for issue #70. Plain Node, no package. Never runs a theme's PHP or JavaScript:
// every file of a theme is read as text and written out as data.
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, copyFileSync, realpathSync, statSync } from 'node:fs'
import { join, dirname, extname, basename, sep } from 'node:path'

// ---------------------------------------------------------------- parser
// Stack-based reader for <!-- wp:name {json} --> ... <!-- /wp:name --> and <!-- wp:name {json} /-->.
const TOKEN = /<!--\s*(\/)?wp:([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?)(?:\s+(\{[\s\S]*?\}))?\s*(\/)?-->/g

export function parseBlocks(src) {
  const root = { children: [] }
  const stack = [root]
  const errors = []
  const push = (n) => stack.at(-1).children.push(n)
  let last = 0
  let m
  TOKEN.lastIndex = 0
  while ((m = TOKEN.exec(src))) {
    if (m.index > last) push({ type: 'html', text: src.slice(last, m.index) })
    last = TOKEN.lastIndex
    const [, close, raw, json, self] = m
    const name = raw.includes('/') ? raw : `core/${raw}`
    if (close) {
      if (stack.length > 1 && stack.at(-1).name === name) stack.pop()
      else errors.push(`unbalanced closer ${name}`)
      continue
    }
    let attrs = {}
    if (json) {
      try { attrs = JSON.parse(json) } catch { errors.push(`bad JSON in ${name}`) }
    }
    const node = { type: 'block', name, attrs, children: [] }
    push(node)
    if (!self) stack.push(node)
  }
  if (last < src.length) push({ type: 'html', text: src.slice(last) })
  if (stack.length > 1) errors.push(`unclosed ${stack.at(-1).name}`)
  return { nodes: root.children, errors }
}

// ---------------------------------------------------------------- small helpers
const preset = (s) => (typeof s === 'string' ? s.replace(/var:preset\|([a-z0-9-]+)\|([\w-]+)/gi, 'var(--wp--preset--$1--$2)') : s)
const kebab = (s) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
const EXTERNAL = /^\s*(https?:)?\/\//i

// HTML kept from a theme goes through here. Returns safe text; notes what was removed.
export function clean(html, note) {
  let out = html
  out = out.replace(/<(script|style|iframe|object|embed|form)\b[\s\S]*?<\/\1>/gi, (m, t) => (note(`removed <${t.toLowerCase()}>`), ''))
  out = out.replace(/<(link|meta)\b[^>]*>/gi, (m, t) => (note(`removed <${t.toLowerCase()}>`), ''))
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, (m) => (note('removed event attribute'), ''))
  out = out.replace(/<(img|source|video|audio|track)\b[^>]*>/gi, (tag) => {
    const urls = [...tag.matchAll(/\s(?:src|srcset|poster)\s*=\s*"([^"]*)"/gi)].map((x) => x[1])
    const ext = urls.find((u) => u.split(',').some((p) => EXTERNAL.test(p)))
    if (ext !== undefined) { note(`removed outside load ${ext.slice(0, 80)}`, true); return '' }
    return tag
  })
  out = out.replace(/url\(\s*(['"]?)\s*(https?:)?\/\/[^)]*\)/gi, (m) => (note(`removed outside url ${m.slice(0, 80)}`, true), 'none'))
  return out.replace(/\{([{%])/g, '&#123;$1') // a theme's text must never become Liquid
}

function patchTag(html, { cls = [], style = '' }) {
  return html.replace(/<([a-z][a-z0-9]*)\b([^>]*?)(\/?)>/i, (m, tag, rest, slash) => {
    if (cls.length) {
      if (/\bclass="/.test(rest)) rest = rest.replace(/class="([^"]*)"/, (_, c) => `class="${c} ${cls.join(' ')}"`)
      else rest += ` class="${cls.join(' ')}"`
    }
    if (style) {
      if (/\bstyle="/.test(rest)) rest = rest.replace(/style="([^"]*)"/, (_, s) => `style="${s.replace(/;?$/, ';')}${style}"`)
      else rest += ` style="${style}"`
    }
    return `<${tag}${rest}${slash}>`
  })
}

// Classes and inline style WordPress adds to a block from its attributes (it does this in PHP at render time).
function blockProps(a, base) {
  const cls = [base]
  if (a.className) cls.push(a.className)
  if (a.align) cls.push(`align${a.align}`)
  if (a.textAlign) cls.push(`has-text-align-${a.textAlign}`)
  if (a.textColor) cls.push(`has-${a.textColor}-color`, 'has-text-color')
  if (a.backgroundColor) cls.push(`has-${a.backgroundColor}-background-color`, 'has-background')
  if (a.fontSize) cls.push(`has-${a.fontSize}-font-size`)
  if (a.fontFamily) cls.push(`has-${a.fontFamily}-font-family`)
  const st = a.style || {}
  const css = []
  const t = st.typography || {}
  for (const k of ['fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing', 'textTransform', 'textDecoration']) if (t[k]) css.push(`${kebab(k)}:${preset(t[k])}`)
  if (st.color?.text) css.push(`color:${preset(st.color.text)}`)
  if (st.color?.background) css.push(`background-color:${preset(st.color.background)}`)
  for (const kind of ['padding', 'margin']) {
    const v = st.spacing?.[kind]
    if (typeof v === 'string') css.push(`${kind}:${preset(v)}`)
    else if (v) for (const [side, val] of Object.entries(v)) if (typeof val === 'string') css.push(`${kind}-${side}:${preset(val)}`)
  }
  return { cls: cls.filter(Boolean), style: css.join(';') }
}

const attrs = (p) => `class="${p.cls.join(' ')}"${p.style ? ` style="${p.style}"` : ''}`

// ---------------------------------------------------------------- the block table
// Static blocks keep the HTML the theme saved. Dynamic blocks have no saved HTML and are generated here.
const STATIC = new Set(['group', 'columns', 'column', 'heading', 'paragraph', 'image', 'buttons', 'button', 'separator', 'spacer', 'list', 'list-item', 'quote', 'pullquote', 'cover', 'media-text', 'table', 'details', 'code', 'preformatted', 'verse', 'social-links', 'social-link', 'gallery', 'more', 'nextpage', 'freeform', 'site-logo-static'].map((n) => `core/${n}`))
const LAYOUT_DEFAULT = { 'core/columns': 'flex', 'core/buttons': 'flex', 'core/social-links': 'flex' }
const DROPPED = { 'core/html': 'custom HTML can hold scripts', 'core/shortcode': 'needs a WordPress plugin', 'core/video': 'media from outside the theme', 'core/audio': 'media from outside the theme', 'core/embed': 'loads another server' }
const QUERY_PAGINATION = new Set(['core/query-pagination', 'core/query-pagination-previous', 'core/query-pagination-next', 'core/query-pagination-numbers'])

function layoutProps(attrs, name, paddingAware) {
  const l = attrs.layout || {}
  const type = l.type || LAYOUT_DEFAULT[name] || 'flow'
  const cls = [`is-layout-${type === 'default' ? 'flow' : type}`]
  const css = []
  if (type === 'flex') {
    if (l.orientation === 'vertical') cls.push('is-vertical')
    if (l.flexWrap === 'nowrap') cls.push('is-nowrap')
    if (l.justifyContent) cls.push(`is-content-justification-${l.justifyContent}`)
  }
  if (type === 'constrained') {
    if (l.contentSize) css.push(`--wp--style--global--content-size:${l.contentSize}`)
    if (l.wideSize) css.push(`--wp--style--global--wide-size:${l.wideSize}`)
    if (paddingAware) cls.push('has-global-padding')
  }
  const g = attrs.style?.spacing?.blockGap
  if (typeof g === 'string') css.push(`--wp--style--block-gap:${preset(g)}`)
  else if (g && g.top) css.push(`--wp--style--block-gap:${preset(g.top)}`)
  return { cls, style: css.join(';') }
}

// ---------------------------------------------------------------- one theme
export function loadTheme(dir) {
  const rd = (p) => readFileSync(join(dir, p), 'utf8')
  const list = (d) => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)) : [])
  const theme = { dir, json: JSON.parse(rd('theme.json')), templates: {}, parts: {}, patterns: {} }
  for (const f of list('templates')) if (f.endsWith('.html')) theme.templates[f.slice(0, -5)] = rd(`templates/${f}`)
  for (const f of list('parts')) if (f.endsWith('.html')) theme.parts[f.slice(0, -5)] = rd(`parts/${f}`)
  for (const f of [...list('patterns').map((x) => `patterns/${x}`), ...list('inc/patterns').map((x) => `inc/patterns/${x}`)]) {
    if (!f.endsWith('.php')) continue
    const text = rd(f)
    // Blockbase registers inc/patterns/<name>.php from PHP under the slug <theme>/<name>
    const slug = /^\s*\*\s*Slug:\s*(\S+)/im.exec(text)?.[1] ?? (f.startsWith('inc/patterns/') ? `${basename(dir)}/${f.slice(13, -4)}` : undefined)
    if (slug) theme.patterns[slug] = text // kept as text only
  }
  theme.styleCss = existsSync(join(dir, 'style.css')) ? rd('style.css') : ''
  return theme
}

// Pattern files are PHP. Read as plain text: keep markup outside <?php ?>, keep literal strings of the
// translation functions, turn "theme directory" into a relative path, drop every other expression and count it.
export function patternToMarkup(text, note) {
  let s = text.replace(/^(\s*<\?php[\s\S]*?\?>)+/, '')
  // only the span of block comments is markup: anything around it (a PHP array, say) is never kept
  const first = s.indexOf('<!-- wp:')
  const lastEnd = Math.max(s.lastIndexOf('-->'), 0) + 3
  s = first < 0 ? '' : s.slice(first, lastEnd)
  s = s.replace(/<\?php\s+echo\s+esc_url\(\s*get_(?:template|stylesheet)_directory_uri\(\)\s*\)\s*;?\s*\?>/g, 'theme')
  s = s.replace(/<\?php\s+(?:echo\s+)?(?:esc_html__|esc_attr__|esc_html_e|esc_attr_e|__|_e)\(\s*(['"])((?:\\.|(?!\1)[\s\S])*)\1[^?]*\?>/g, (m, q, lit) => lit.replace(/\\(['"])/g, '$1'))
  s = s.replace(/<\?php[\s\S]*?\?>/g, () => (note('php expression dropped'), ''))
  return s
}

export function convertTheme(theme, { patterns = false } = {}) {
  const t0 = performance.now()
  const result = { files: {}, report: { unmapped: {}, notes: {}, external: [], assets: new Set(), phpDropped: 0, errors: [] }, perFile: {} }
  const paddingAware = !!theme.json.settings?.useRootPaddingAwareAlignments

  function convertSource(markup, file, depth = 0, loop = false) {
    const info = (result.perFile[file] ??= { unmapped: [], notes: {}, includes: new Set(), loop: false })
    const note = (msg, ext) => {
      info.notes[msg.replace(/ (outside (load|url) ).*/, '$1')] = (info.notes[msg.replace(/ (outside (load|url) ).*/, '$1')] || 0) + 1
      if (ext) result.report.external.push({ file, what: msg })
      if (msg === 'php expression dropped') result.report.phpDropped++
    }
    const { nodes, errors } = parseBlocks(markup)
    for (const e of errors) result.report.errors.push(`${file}: ${e}`)
    const drop = (name, why) => { info.unmapped.push({ block: name, why }) }

    function emitNodes(list, ctx) {
      return list.map((n) => (n.type === 'html' ? clean(n.text, note) : emitBlock(n, ctx))).join('')
    }
    function container(n, ctx, extra) {
      // Saved HTML of a container: patch its opening tag with the classes WordPress adds at render time.
      const lp = layoutProps(n.attrs, n.name, paddingAware)
      const kids = n.children.map((c, i) => (c.type === 'html' ? clean(c.text, note) : emitBlock(c, ctx)))
      const first = n.children.findIndex((c) => c.type === 'html' && /<[a-z]/i.test(c.text))
      if (first >= 0) kids[first] = patchTag(kids[first], { cls: [...lp.cls, ...(extra || [])], style: lp.style })
      return kids.join('')
    }
    function emitBlock(n, ctx) {
      const a = n.attrs
      const short = n.name.replace(/^core\//, '')
      if (STATIC.has(n.name)) {
        return container(n, ctx)
      }
      if (DROPPED[n.name]) return drop(n.name, DROPPED[n.name]), ''
      const item = ctx.loop ? 'item' : 'page'
      const href = ctx.loop ? '{{ item.url }}' : '{{ page.url | default: "#" }}'
      switch (n.name) {
        case 'core/template-part': {
          const slug = a.slug
          if (!theme.parts[slug]) return drop(n.name, `part "${slug}" not in theme`), ''
          info.includes.add(slug)
          const tag = a.tagName || 'div'
          return `<${tag} class="wp-block-template-part">{% include 'parts/${slug}' %}</${tag}>`
        }
        case 'core/pattern': {
          if (!patterns) return drop(n.name, 'pattern is a PHP file'), ''
          const text = theme.patterns[a.slug]
          if (!text || depth > 4) return drop(n.name, `pattern "${a.slug}" not readable`), ''
          const nested = convertSource(patternToMarkup(text, note), file, depth + 1, ctx.loop)
          return nested.body.replace(/(src|href)="theme\//g, (m, k) => `${k}="../theme/`)
        }
        case 'core/site-title': {
          const level = a.level === 0 ? 0 : a.level || 1
          const p = blockProps(a, 'wp-block-site-title')
          const inner = a.isLink === false ? '{{ site.name }}' : '<a href="/" rel="home">{{ site.name }}</a>'
          return level === 0 ? `<p ${attrs(p)}>${inner}</p>` : `<h${level} ${attrs(p)}>${inner}</h${level}>`
        }
        case 'core/site-tagline': return `<p ${attrs(blockProps(a, 'wp-block-site-tagline'))}>{{ site.tagline }}</p>`
        case 'core/site-logo': return '{% if site.logo %}<div class="wp-block-site-logo"><a href="/"><img src="{{ site.logo }}" alt="{{ site.name }}"></a></div>{% endif %}'
        case 'core/navigation': {
          const lp = layoutProps({ layout: { type: 'flex', ...(a.layout || {}) } }, n.name)
          const p = blockProps(a, 'wp-block-navigation')
          p.cls.push(...lp.cls)
          note('navigation is a plain list: no menu button on small screens')
          return `<nav ${attrs(p)} aria-label="Main"><ul class="wp-block-navigation__container">{% for link in site.menus.main %}<li class="wp-block-navigation-item"><a class="wp-block-navigation-item__content" href="{{ link.url }}">{{ link.label }}</a></li>{% endfor %}</ul></nav>`
        }
        case 'core/post-title':
        case 'core/query-title': {
          const level = a.level || (n.name === 'core/query-title' ? 1 : 2)
          const p = blockProps(a, n.name === 'core/query-title' ? 'wp-block-query-title' : 'wp-block-post-title')
          const text = n.name === 'core/query-title' ? '{{ page.title }}' : ctx.loop && a.isLink !== false ? `<a href="${href}">{{ ${item}.title }}</a>` : `{{ ${item}.title }}`
          return `<h${level} ${attrs(p)}>${text}</h${level}>`
        }
        case 'core/post-content': {
          const lay = a.layout || { type: 'constrained' }
          const lp = layoutProps({ layout: lay }, n.name, paddingAware)
          const p = blockProps(a, 'entry-content wp-block-post-content')
          p.cls.push(...lp.cls)
          return `<div ${attrs(p)}>{{ page.body }}</div>`
        }
        case 'core/post-featured-image': return '{% if page.image %}<figure class="wp-block-post-featured-image"><img src="{{ page.image }}" alt=""></figure>{% endif %}'
        case 'core/post-date': return `<div ${attrs(blockProps(a, 'wp-block-post-date'))}><time>{{ ${item}.date | date: "%-d %B %Y" }}</time></div>`
        case 'core/post-excerpt': return `<div ${attrs(blockProps(a, 'wp-block-post-excerpt'))}><p class="wp-block-post-excerpt__excerpt">{{ ${item}.excerpt }}</p></div>`
        case 'core/post-author-name': return `<div ${attrs(blockProps(a, 'wp-block-post-author-name'))}>{{ ${item}.author }}</div>`
        case 'core/post-terms': return `<div ${attrs(blockProps(a, 'wp-block-post-terms'))}>{{ ${item}.category }}</div>`
        case 'core/term-description': return `<div ${attrs(blockProps(a, 'wp-block-term-description'))}></div>`
        case 'core/query': {
          info.loop = true
          const lp = layoutProps(a, n.name)
          const inner = emitNodes(n.children, { ...ctx, inQuery: true })
          return `<div class="wp-block-query ${lp.cls.join(' ')}">${inner}</div>`
        }
        case 'core/post-template': {
          const lp = layoutProps({ layout: a.layout || { type: 'default' } }, n.name)
          const body = emitNodes(n.children, { ...ctx, loop: true })
          return `<ul class="wp-block-post-template ${lp.cls.join(' ')}">{% for item in news %}<li class="wp-block-post">${body}</li>{% endfor %}</ul>`
        }
        default:
          if (QUERY_PAGINATION.has(n.name)) return drop(n.name, 'sample site has no pages of news'), ''
          return drop(n.name, 'no mapping'), ''
      }
    }
    const body = emitNodes(nodes, { loop })
    return { body }
  }

  for (const [slug, markup] of Object.entries(theme.parts)) {
    result.files[`parts/${slug}.liquid`] = convertSource(markup, `parts/${slug}`).body
  }
  // The six kinds of Akrogon page, each derived from a WordPress template (the table is in the README).
  const t = theme.templates
  const pick = (...names) => names.find((x) => t[x] !== undefined)
  const MAP = {
    home: pick('front-page', 'page', 'index'),
    page: pick('page', 'index'),
    news: pick('home', 'index'),
    event: pick('single', 'index'),
    contact: pick('page', 'index'),
    404: pick('404', 'index'),
  }
  result.mapping = MAP
  for (const [kind, src] of Object.entries(MAP)) {
    if (!src) { result.report.errors.push(`no template for ${kind}`); continue }
    const body = convertSource(t[src], `templates/${kind}`).body
    result.files[`templates/${kind}.liquid`] = `<div class="wp-site-blocks">${body}</div>`
  }

  // effective unmapped per template = own + every part it includes (recursively)
  for (const [kind] of Object.entries(MAP)) {
    const seen = new Set()
    const walk = (f) => {
      if (seen.has(f)) return []
      seen.add(f)
      const i = result.perFile[f]
      if (!i) return []
      return [...i.unmapped, ...[...i.includes].flatMap((s) => walk(`parts/${s}`))]
    }
    result.report.unmapped[kind] = walk(`templates/${kind}`)
  }
  for (const [f, i] of Object.entries(result.perFile)) for (const [k, v] of Object.entries(i.notes)) result.report.notes[k] = (result.report.notes[k] || 0) + v

  const css = themeJsonToCss(theme, result.report, (p) => result.report.assets.add(p))
  result.files['assets/theme.css'] = css
  result.ms = performance.now() - t0
  return result
}

// ---------------------------------------------------------------- theme.json to CSS
const LAYOUT_CSS = `
*,::before,::after{box-sizing:border-box}
img,svg,video{max-width:100%;height:auto}
.is-layout-flow>*,.is-layout-constrained>*{margin-block-start:0;margin-block-end:0}
.is-layout-flow>*+*,.is-layout-constrained>*+*{margin-block-start:var(--wp--style--block-gap,1.5rem)}
.is-layout-constrained>:where(:not(.alignleft):not(.alignright):not(.alignfull)){max-width:var(--wp--style--global--content-size);margin-left:auto;margin-right:auto}
.is-layout-constrained>.alignwide{max-width:var(--wp--style--global--wide-size);margin-left:auto;margin-right:auto}
.is-layout-flex{display:flex;flex-wrap:wrap;align-items:center;gap:var(--wp--style--block-gap,.5em)}
.is-layout-flex.is-nowrap{flex-wrap:nowrap}
.is-layout-flex.is-vertical{flex-direction:column;align-items:flex-start}
.is-layout-flex>*{margin:0}
.is-layout-grid{display:grid;gap:var(--wp--style--block-gap,1.5rem)}
.is-content-justification-center{justify-content:center}.is-content-justification-left{justify-content:flex-start}
.is-content-justification-right{justify-content:flex-end}.is-content-justification-space-between{justify-content:space-between}
.is-vertical.is-content-justification-center{align-items:center}.is-vertical.is-content-justification-right{align-items:flex-end}
.wp-block-columns{display:flex;flex-wrap:wrap;gap:var(--wp--style--block-gap,2em);align-items:normal}
.wp-block-column{flex-grow:1;min-width:0;flex-basis:100%}
@media(min-width:782px){.wp-block-columns{flex-wrap:nowrap}.wp-block-column{flex-basis:0}.wp-block-column[style*=flex-basis]{flex-grow:0}}
.alignfull{width:auto}.alignleft{float:left;margin-right:1em}.alignright{float:right;margin-left:1em}
.has-text-align-center{text-align:center}.has-text-align-right{text-align:right}.has-text-align-left{text-align:left}
.wp-block-button__link{display:inline-block;text-align:center;text-decoration:none;cursor:pointer}
.wp-block-cover{position:relative;display:flex;align-items:center;justify-content:center;min-height:430px;padding:1em;overflow:hidden}
.wp-block-cover__background{position:absolute;inset:0;opacity:.5}.wp-block-cover__inner-container{position:relative;z-index:1;width:100%}
.wp-block-navigation__container,.wp-block-post-template{list-style:none;margin:0;padding:0}
.wp-block-navigation__container{display:flex;flex-wrap:wrap;gap:var(--wp--style--block-gap,1.5em)}
.wp-block-navigation-item__content,.wp-block-site-title a{text-decoration:none}
.wp-block-separator{border:0;border-top:2px solid currentColor}
.wp-block-post-content-wrap{display:block}
.has-global-padding{padding-right:var(--wp--style--root--padding-right,0);padding-left:var(--wp--style--root--padding-left,0)}
.has-global-padding>.alignfull{margin-right:calc(var(--wp--style--root--padding-right,0)*-1);margin-left:calc(var(--wp--style--root--padding-left,0)*-1)}
:where(.has-global-padding) :where(.has-global-padding){padding-right:0;padding-left:0}
:where(.has-global-padding) :where(.has-global-padding)>.alignfull{margin-right:0;margin-left:0}
`

function styleDecls(st, ctxRoot) {
  const d = []
  if (!st) return d
  const c = st.color || {}
  if (c.text) d.push(`color:${preset(c.text)}`)
  if (c.background) d.push(`background-color:${preset(c.background)}`)
  if (c.gradient) d.push(`background:${preset(c.gradient)}`)
  const t = st.typography || {}
  for (const k of Object.keys(t)) d.push(`${kebab(k)}:${preset(t[k])}`)
  for (const kind of ['padding', 'margin']) {
    const v = st.spacing?.[kind]
    if (typeof v === 'string') d.push(`${kind}:${preset(v)}`)
    else if (v) for (const [side, val] of Object.entries(v)) d.push(`${kind}-${side}:${preset(val)}`)
  }
  if (st.spacing?.blockGap && ctxRoot) d.push(`--wp--style--block-gap:${preset(st.spacing.blockGap)}`)
  if (st.dimensions?.minHeight) d.push(`min-height:${preset(st.dimensions.minHeight)}`)
  const b = st.border || {}
  if (b.radius) d.push(`border-radius:${typeof b.radius === 'string' ? preset(b.radius) : Object.values(b.radius).map(preset).join(' ')}`)
  for (const k of ['width', 'style', 'color']) if (typeof b[k] === 'string') d.push(`border-${k}:${preset(b[k])}`)
  for (const side of ['top', 'right', 'bottom', 'left']) if (b[side] && typeof b[side] === 'object') for (const [k, v] of Object.entries(b[side])) if (typeof v === 'string') d.push(`border-${side}-${k}:${preset(v)}`)
  if (st.shadow) d.push(`box-shadow:${preset(st.shadow)}`)
  return d
}

function blockSelector(name) {
  const n = name.replace(/^core\//, '').replace('/', '-')
  if (n === 'paragraph') return 'p'
  if (n === 'heading') return 'h1,h2,h3,h4,h5,h6'
  return `.wp-block-${n}`
}
const ELEMENT_SEL = { link: 'a:where(:not(.wp-element-button))', button: '.wp-element-button,.wp-block-button__link', heading: 'h1,h2,h3,h4,h5,h6', h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', caption: 'figcaption', cite: 'cite' }

function rulesFor(st, sel, out, isRoot) {
  if (!st) return
  const d = styleDecls(st, isRoot)
  if (d.length) out.push(`${sel}{${d.join(';')}}`)
  for (const [el, es] of Object.entries(st.elements || {})) {
    const esel = ELEMENT_SEL[el]
    if (!esel) continue
    const scoped = esel.split(',').map((x) => (isRoot ? x : `${sel} ${x}`)).join(',')
    const ed = styleDecls(es)
    if (ed.length) out.push(`${scoped}{${ed.join(';')}}`)
    for (const [ps, pv] of Object.entries(es)) {
      if (ps.startsWith(':')) {
        const pd = styleDecls(pv)
        if (pd.length) out.push(scoped.split(',').map((x) => `${x}${ps}`).join(',') + `{${pd.join(';')}}`)
      }
    }
  }
  if (typeof st.css === 'string') out.push(st.css.includes('&') ? st.css.replace(/&/g, sel) : `${sel}{${st.css}}`) // nested CSS, as WordPress does
}

export function themeJsonToCss(theme, report, wantAsset) {
  const j = theme.json
  const s = j.settings || {}
  const vars = []
  const classes = []
  const defined = new Set()
  const def = (n, v) => { vars.push(`--wp--preset--${n}:${preset(v)}`); defined.add(`--wp--preset--${n}`) }
  for (const c of s.color?.palette || []) {
    def(`color--${c.slug}`, c.color)
    classes.push(`.has-${c.slug}-color{color:var(--wp--preset--color--${c.slug})!important}.has-${c.slug}-background-color{background-color:var(--wp--preset--color--${c.slug})!important}.has-${c.slug}-border-color{border-color:var(--wp--preset--color--${c.slug})!important}`)
  }
  for (const g of s.color?.gradients || []) { def(`gradient--${g.slug}`, g.gradient); classes.push(`.has-${g.slug}-gradient-background{background:var(--wp--preset--gradient--${g.slug})!important}`) }
  for (const f of s.typography?.fontSizes || []) {
    let size = f.size
    const fl = f.fluid
    if (fl && typeof fl === 'object' && fl.min && fl.max) size = `clamp(${fl.min}, calc(${fl.min} + (${parseFloat(fl.max)} - ${parseFloat(fl.min)}) * ((100vw - 20rem) / 80)), ${fl.max})`
    def(`font-size--${f.slug}`, size)
    classes.push(`.has-${f.slug}-font-size{font-size:var(--wp--preset--font-size--${f.slug})!important}`)
  }
  const fontFaces = []
  for (const f of s.typography?.fontFamilies || []) {
    def(`font-family--${f.slug}`, f.fontFamily)
    classes.push(`.has-${f.slug}-font-family{font-family:var(--wp--preset--font-family--${f.slug})!important}`)
    for (const ff of f.fontFace || []) {
      const srcs = []
      for (const src of ff.src || []) {
        const path = String(src).replace(/^file:\.\//, '')
        if (/^(https?:)?\/\//.test(path)) { report.external.push({ file: 'theme.json', what: `font ${path.slice(0, 80)}` }); continue }
        if (!path.endsWith('.woff2')) continue
        wantAsset(path)
        srcs.push(`url("${path.replace(/^assets\//, '')}") format("woff2")`)
      }
      if (srcs.length) fontFaces.push(`@font-face{font-family:${JSON.stringify(ff.fontFamily)};font-style:${ff.fontStyle || 'normal'};font-weight:${ff.fontWeight || '400'};font-display:swap;src:${srcs.join(',')}}`)
    }
  }
  const sizes = s.spacing?.spacingSizes || []
  for (const sp of sizes) def(`spacing--${sp.slug}`, sp.size)
  for (const sh of s.shadow?.presets || []) def(`shadow--${sh.slug}`, sh.shadow)
  const flat = (o, p) => { for (const [k, v] of Object.entries(o || {})) typeof v === 'object' && v ? flat(v, `${p}--${kebab(k)}`) : vars.push(`--wp--custom${p}--${kebab(k)}:${preset(String(v))}`) }
  flat(s.custom, '')
  if (s.layout?.contentSize) vars.push(`--wp--style--global--content-size:${s.layout.contentSize}`)
  if (s.layout?.wideSize) vars.push(`--wp--style--global--wide-size:${s.layout.wideSize}`)
  const out = [':root{' + vars.join(';') + '}']
  out.push(LAYOUT_CSS)
  out.push(...fontFaces, ...classes)
  const st = j.styles || {}
  const pad = st.spacing?.padding
  const aware = !!s.useRootPaddingAwareAlignments
  if (pad && aware) {
    const side = (k) => preset(pad[k] || '0')
    out.push(`:root{--wp--style--root--padding-top:${side('top')};--wp--style--root--padding-right:${side('right')};--wp--style--root--padding-bottom:${side('bottom')};--wp--style--root--padding-left:${side('left')}}`)
    out.push('.wp-site-blocks{padding-top:var(--wp--style--root--padding-top);padding-bottom:var(--wp--style--root--padding-bottom)}')
    const rest = { ...st, spacing: { ...st.spacing, padding: undefined } }
    rulesFor(rest, 'body', out, true)
    out.push('.wp-site-blocks>.wp-block-template-part,.wp-site-blocks>main{margin-block-start:0}')
  } else rulesFor(st, 'body', out, true)
  out.push('body{margin:0}.wp-site-blocks>*+*{margin-block-start:var(--wp--style--block-gap,1.5rem)}')
  for (const [name, bs] of Object.entries(st.blocks || {})) rulesFor(bs, blockSelector(name), out, false)
  if (typeof st.css === 'string') out.push(st.css)
  // theme's own style.css, without its header comment
  const styleCss = theme.styleCss.replace(/^\s*\/\*[\s\S]*?\*\//, '')
  const scrubbed = styleCss
    .replace(/@import[^;]*;/g, (m) => (report.external.push({ file: 'style.css', what: `import ${m.slice(0, 60)}` }), ''))
    .replace(/url\(\s*(['"]?)\s*(https?:)?\/\/[^)]*\)/gi, (m) => (report.external.push({ file: 'style.css', what: `url ${m.slice(0, 60)}` }), 'none'))
  out.push(scrubbed)
  let css = out.join('\n')
  css = css.replace(/@import[^;]*;/g, (m) => (report.external.push({ file: 'theme.css', what: `import ${m.slice(0, 60)}` }), ''))
  // variables used but never defined here (WordPress core supplies some defaults)
  const used = new Set([...css.matchAll(/var\((--wp--preset--[\w-]+)/g)].map((m) => m[1]))
  report.cssUsed = used
  report.cssDefined = defined
  return css
}

// ---------------------------------------------------------------- output and the (partial) theme check
const ALLOWED = new Set(['.liquid', '.json', '.css', '.js', '.woff2', '.png', '.jpg', '.webp', '.txt'])
export function writeTheme(theme, result, outDir, { patterns } = {}) {
  mkdirSync(outDir, { recursive: true })
  const written = {}
  for (const [path, text] of Object.entries(result.files)) {
    mkdirSync(dirname(join(outDir, path)), { recursive: true })
    writeFileSync(join(outDir, path), text)
    written[path] = Buffer.byteLength(text)
  }
  // fonts named in theme.json, and images named by readable patterns, copied as data
  const assets = new Set(result.report.assets)
  if (patterns) for (const text of Object.values(result.files)) for (const m of text.matchAll(/(?:src|srcset)="\.\.\/theme\/(assets\/[^"\s,]+)/g)) assets.add(m[1])
  for (const a of assets) {
    const from = assetFile(theme.dir, a)
    if (!from) continue
    const to = a.startsWith('assets/fonts/') ? join(outDir, a) : join(outDir, 'theme', a)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    written[a.startsWith('assets/fonts/') ? a : `theme/${a}`] = statSync(from).size
  }
  return written
}

// The names come from the theme, which is untrusted: only a font or picture below assets/, whose real path (after links) is inside the theme.
export function assetFile(dir, name) {
  if (!/^assets\/[\w@ ./-]+\.(woff2?|ttf|otf|jpe?g|png|webp|gif)$/i.test(name) || name.split('/').includes('..') || !existsSync(join(dir, name))) return null
  const real = realpathSync(join(dir, name))
  return real.startsWith(realpathSync(dir) + sep) ? real : null
}

export function checkTheme(files, liquidEngine) {
  const problems = []
  const names = Object.keys(files)
  if (names.length > 300) problems.push(`${names.length} files, limit 300`)
  let total = 0
  for (const [p, size] of Object.entries(files)) {
    total += size
    const ext = extname(p)
    if (!ALLOWED.has(ext)) problems.push(`${p}: extension ${ext} not allowed`)
    if (['.liquid', '.css', '.json', '.js', '.txt'].includes(ext) && size > 200 * 1024) problems.push(`${p}: ${Math.round(size / 1024)} KB text, limit 200 KB`)
    if (['.woff2', '.png', '.jpg', '.webp'].includes(ext) && size > 300 * 1024) problems.push(`${p}: ${Math.round(size / 1024)} KB binary, limit 300 KB`)
  }
  if (total > 2 * 1024 * 1024) problems.push(`total ${(total / 1048576).toFixed(1)} MB, limit 2 MB`)
  return problems
}
