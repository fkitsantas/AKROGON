# WordPress block theme import experiment (issue #70)

Throwaway research under `docs/research/`. Nothing here is product code, and no theme file is stored in the repository (converted output, screenshots and downloads live in a scratch folder).

## The question

Can WordPress block themes be converted into Akrogon templates (Liquid) well enough to promise the feature (plan section 7C, W7)? The fail rule: fewer than 3 of 5 themes passing means W7 is not promised in Phase 3.

## Method

1. Five themes downloaded from `downloads.wordpress.org` (listing from `api.wordpress.org`, generic client name, nothing else sent). Each archive went into its own empty folder; names were checked for `..`, absolute paths and links before extracting. No theme PHP or JavaScript was run, and no interpreter was started inside a theme folder; the converter reads files as text.
2. `convert.mjs` (plain Node, no package): a stack-based parser for `<!-- wp:name {json} -->`, a table of block mappings, `theme.json` to CSS variables and preset classes, a small stylesheet that replaces the layout CSS WordPress generates at run time, and a partial check of the plan's theme limits. Dynamic blocks are generated; static blocks keep the HTML the theme saved, cleaned (scripts, handlers, outside loads removed and counted; `{{` and `{%` defused).
3. `run.mjs` renders with LiquidJS 10.31.0 (installed in the scratch folder only; `outputEscape` escapes everything except a `Safe` object, as the plan says) the six page kinds with the invented lodge in `sample.mjs`. `shoot.mjs` takes screenshots in Google Chrome headless with JavaScript off and every non-`file:` request refused and counted (result: 0 refused, so nothing loads from outside). `compare.mjs` builds `compare.html`.
4. Two variants per theme, because the result depends on it:
   - **A, strict** (the task as written): `wp:pattern` is never converted. PHP patterns are not carried over.
   - **B, patterns read as text** (a deviation, for the owner to rule on): the pattern `.php` is read as text, only the span of block markup is kept, translation strings are kept as literal text, every other PHP expression is dropped and counted. No PHP is executed or carried over, but the pattern's markup, including its demo wording, is.

Mapping of WordPress templates to the six Akrogon page kinds (WordPress has no event or contact template, so those are derived): home = `front-page` else `page` else `index`; page = `page`; news = `home` else `index`; event = `single`; contact = `page`; 404 = `404`. Event lists have no WordPress block and are not shown. Blocks mapped: group, columns, column, heading, paragraph, image, buttons, button, separator, spacer, list, quote, cover, media-text, table, details, code, social-links and similar (kept as saved); template-part (include), site-title, site-tagline, site-logo (only if the lodge has one), navigation (plain list from the menu), post-title, post-content, post-featured-image, post-date, post-excerpt, post-author-name, post-terms, query-title, query, post-template. Dropped on purpose: html, shortcode, video, audio, embed. Everything else is reported as not converted.

Sample content is an invented lodge ("Hollow Oak Lodge No. 9999"); no real lodge, no UGLE branding.

## Themes

| Theme | Version | Address | Licence in its own files | Bundled fonts | Bundled images |
|---|---|---|---|---|---|
| Twenty Twenty-Five | 1.5 | wordpress.org/themes/twentytwentyfive | GPL v2 or later (style.css and readme agree) | 44 woff2, OFL 1.1 credited for Fira Code, Manrope, Vollkorn, Fira Sans, Platypi, Ysabeau Office, Literata, Roboto Slab, Beiruti | 36 webp; readme lists CC0 (rawpixel) images by name. Not confirmed: that all 36 files are in that list |
| Twenty Twenty-Four | 1.6 | wordpress.org/themes/twentytwentyfour | GPL v2 or later | 8 woff2: Cardo, Instrument Sans, Inter, Jost, OFL 1.1 (licence files present) | 10 webp: CC0 (rawpixel) listed; one icon under Unicode licence v3 |
| Ollie | 1.6.6 | wordpress.org/themes/ollie | Conflict: style.css says GPL v3 or later with a GPL-2.0 URI, readme says v2 or later, LICENSE file is GPL v3. Not confirmed which applies | 8 woff2; only Mona Sans (OFL 1.1) is credited. Not confirmed: Fraunces, DM Sans, Source Serif, Space Grotesk, Big Shoulders, Montagu Slab, Geist (probably OFL, no statement) | No image files; readme says media are CC0, but only fonts and CSS ship |
| Frost | 1.0.10 | wordpress.org/themes/frost | Conflict: style.css says GPL v3, readme text says v2 or later. Not confirmed | 1 woff2: Outfit, OFL 1.1 (file present) | 6 jpg and 1 png samples: no licence stated. Not confirmed |
| Blockbase | 3.1.30 | wordpress.org/themes/blockbase | GPL v2 or later | 734 woff2 in 31 folders; only one OFL file found (arvo); the rest not confirmed | 4 small svg icons (no statement); screenshot is a CC0 painting. Not confirmed |

All addresses are on `https://wordpress.org/themes/<slug>/`; downloads were `https://downloads.wordpress.org/theme/<slug>.<version>.zip`. Blockbase is a parent theme meant to be used through child themes (the child supplies fonts and colours), which makes it a weak corpus pick: noted, kept.

## Results

Conversion time is the median of 5 runs of parse, generate and CSS (no render, no screenshots, includes JIT warm-up): every theme took under 25 ms in the slowest run, against a limit of 2 s. All six pages rendered without a Liquid error for every theme and variant. No script, no PHP and no outside load reached the output (checked in the render step and by refusing network in the browser). Parser errors: 0 on all five themes.

"Not converted" is counted per template and includes the parts and patterns it pulls in.

| Theme | Pages rendered | A: blocks not converted (home / page / news / event / contact / 404) | B: blocks not converted (same order) | Time A / B | Lost |
|---|---|---|---|---|---|
| Twenty Twenty-Five | 6/6 | 2 / 2 / 4 / 6 / 2 / 3 (all `pattern`) | 0 / 0 / 2 / 3 / 0 / 1 (search, query-no-results, query-pagination, post-navigation-link x2, comments) | 2.4 / 2.1 ms | A: header and footer empty. B: footer shows the menu twice, small-screen menu button, fluid font sizes; one spacing variable undefined |
| Twenty Twenty-Four | 6/6 | 1 / 1 / 2 / 4 / 1 / 2 | 0 / 0 / 2 / 3 / 0 / 1 | 0.8 / 2.4 ms | A: header, footer empty. B: footer's demo columns repeat the menu; Inter font file 319 KB is over the plan's 300 KB limit; 47 PHP expressions dropped |
| Ollie | 6/6 | 1 / 1 / 1 / 1 / 1 / 1 (all `pattern`) | 0 / 0 / 2 / 2 / 0 / 1 (search, post-author x2, query-pagination, comments) | 0.9 / 1.9 ms | A: every page is blank (the page, post and index templates are one pattern). B: the theme's own screenshot uses a different header (Download button) than the header pattern the part names, so that differs; footer carries demo text from the theme; the 21 CSS files in assets (enqueued by PHP, not readable by this method) are not carried |
| Frost | 6/6 | 2 / 2 / 3 / 3 / 2 / 3 | 0 / 0 / 0 / 1 / 0 / 1 (comments, search) | 0.6 / 0.8 ms | A: header, footer empty. B: footer text is the theme's demo ("Your Company LLC", Facebook, LinkedIn, Instagram, with links to outside sites) |
| Blockbase | 6/6 | 3 / 3 / 4 / 4 / 3 / 4 | 2 / 2 / 3 / 3 / 2 / 2 (header pattern named by the theme does not exist; comments; search; post-author; pagination) | 0.9 / 0.5 ms | A and B: no header, no colours, no content width (they come from a customizer and a child theme, not from theme.json); footer is only "Proudly powered by WordPress" |

Plan limits: all five fit the 300-file and 2 MB limits. Only one file broke a limit (Twenty Twenty-Four's Inter font, 319 KB against 300 KB). Image files named in patterns were copied for the screenshots; Akrogon would have to store them as theme files (webp is allowed, svg is not).

### Opinions on the screenshots (mine; the owner judges "recognisable")

What a person notices first, comparing variant B with the theme's own screenshot (which is a pattern-built demo page, so only header, footer, type and colour can fairly be compared):

- **Twenty Twenty-Five:** B looks like the theme: same sans type, plain white page, header with title left and menu right. Footer repeats the menu (two navigation blocks both show the one menu). In A the pages are a bare column of text with no header or footer.
- **Twenty Twenty-Four:** B has the pale grey background, serif headings and the same header; the demo footer is crowded with repeated menus. Headings sit tight against the text above. In A: no header or footer.
- **Ollie:** B has the typeface and heading style, but loses the white header band and the purple accents (and shows a different header from its screenshot), so a person would see a plain page; the news cards (purple background) do show its look. In A every page is empty.
- **Frost:** B is the closest of the five: the Outfit type, black on white and the header and footer layout match. The blue buttons of the original are in patterns that were not on these pages. After fixing two converter bugs found during viewing (a theme `css` rule that squeezed everything into a 100 px column, and pattern text from a PHP array leaking into Blockbase), this theme looked right at both widths.
- **Blockbase:** it would not be recognised. No coloured title, no header, no content width, just text on white.

If the owner counts a theme as recognisable in B, my opinion is that Twenty Twenty-Five, Twenty Twenty-Four and Frost would be candidates, with Ollie doubtful and Blockbase not. That is an opinion, not a result of the rule.

## Parser tests

`node --test docs/research/wordpress-import/convert.test.mjs` (7 tests, all pass, Node 26): nested blocks of the same name, self-closing, namespaced and unknown blocks, unbalanced closer, unclosed opener, bad JSON, removal of scripts, handlers and outside loads, defusing of `{{` and `{%`, pattern PHP handling (strings read, other expressions dropped and counted), a tiny invented theme end to end, and the size and extension limits. The tests were written with the code; I did not show them failing against a broken parser.

## Recommendation by the fail rule (plan 7C)

Pass needs, for at least 3 of 5 themes: six templates rendered (all five do, both variants); recognisable header and footer (owner's call); at most 3 not converted per template; no script or PHP carried over (true); passes the Part 4 theme check (not measured, the check does not exist yet; my partial version found one failure); conversion under 2 s (all pass).

- **As the rules stand (A, patterns never carried over): fail.** Three of five themes keep their header and footer in patterns, so those parts convert to nothing, and Ollie's pages are entirely blank. Twenty Twenty-Five, Twenty Twenty-Four and Blockbase also break the 3-per-template limit. At most two themes pass the count and none passes recognisability.
- **If the owner allows reading pattern files as text (B): borderline pass on the count** (all five have 3 or fewer per template), with recognisability for the owner to judge from `compare.html`; my opinion is three themes are candidates. The cost: the imported header and footer carry the theme's demo wording and outside links that the lodge must edit, and the menu behaviour on small screens and every dynamic block beyond the table are lost.

Recommendation: do not promise "import a WordPress theme" in Phase 3. If the owner accepts variant B, promise only "import design settings (colours, fonts, spacing) and the templates, with a report, and expect to edit the header and footer"; otherwise fall back to "convert design settings and CSS only", which the same converter already produces (the CSS is the best-converted part in every theme), and keep "run WordPress alongside Akrogon" as the documented route.

## Known limits of this experiment

Single viewport widths of 390 and 1280 only; one stylesheet of my own stands in for WordPress's layout engine, so some difference from the originals is mine, not the theme's; fluid typography and spacing scales are approximated; style variations (`styles/*.json`), child-theme inheritance and block style variations are ignored; CSS files that functions.php enqueues are not carried (PHP is not read); licence checks are from the files only. LiquidJS was installed from the npm registry (registry.npmjs.org), a host outside the two named; the commander dependency it pulls in is unused.
