# Plan: the public website, its pages, blocks and themes (#157)

**Status: *Planned*. Steps 0 and 1 below are written; step 0 has not been run (it needs a browser); nothing is on a screen yet.**

Sources: [theme-strategy.md](../theme-strategy.md) (design, security, order of work), the roadmap's Phase 3, risk R16 (Puck and the keyboard), and the sandbox experiment of [#69](https://github.com/fkitsantas/AKROGON/issues/69) on the branch `research/site-sandbox` (`docs/research/site-sandbox/README.md`, with its results). The roadmap says the page-builder accessibility test comes first; theme-strategy says the sandbox proof comes first. The sandbox proof has been run (Chromium, Chrome, WebKit; Firefox once), so what is left of it is the six changes it asked for. Both are step 0 and step 1.

## Goal
A lodge, and a chapter that shares the installation, can each keep a public website: pages built from blocks, a menu, pictures, news and events from the calendar, a contact form, drafts and versions, and a theme the lodge can change. Public pages and the members' area share one address, so every themed page is sent sandboxed and theme code never loads in the members' area. No theme code runs on the server except Liquid templates over published data.

## What the experiment changed in the design (to be written into theme-strategy.md when step 1 is merged)
1. Keep the header `Content-Security-Policy: sandbox allow-forms allow-scripts` with no `allow-same-origin`, popups, top navigation, modals or downloads.
2. The pass rule says: no request authorised as the officer **except** a plain top-level GET that changes nothing and whose answer the page cannot read ("nav only"). Chrome's `rel=prerender` is a GET with the cookie: theme output has `prerender` links removed, and the test keeps the class apart.
3. `Cross-Origin-Opener-Policy: same-origin` on every non-public page (closes `window.name` and `window.opener`).
4. A sandboxed theme page is never framed in the members' area unless the frame has `sandbox=""`. Previews open in their own tab.
5. A stricter same-site check on every change: refuse `Origin: null`, and refuse a non-GET whose `Sec-Fetch-Site` is not `same-origin` (WebKit sends the Lax cookie from a sandboxed frame).
6. The session cookie stays `SameSite=Lax`; no members' GET address ever answers with script, CSS or JSON.

## Tables (both families, code-first; none is built yet)
Every row has `body` (`lodge` or `chapter`): the two bodies keep separate pages. Themes are for the installation.

| Table | Holds |
|---|---|
| `site_pages` | `id`, `body`, `slug` (unique per body), `parent_id`, `title`, `status` draft/published, `published_version_id`, `in_menu`, `sort`, timestamps |
| `site_page_versions` | `id`, `page_id`, `number`, `blocks` (JSON in the Akrogon block schema), `template`, `author_user_id`, `author_name`, `author_office`, `note`, `created_at`. Never updated or deleted |
| `site_menus` | `body`, `name`, `items` JSON (page ids and outside addresses) |
| `site_posts` | news: `id`, `body`, `slug`, `title`, `summary`, `published_at`, a version table like pages |
| `site_media` | a row pointing at a `files` row, with `alt_text` (required) and `public` true. A public file is a different record from a members' file: it is never served from `/files` |
| `site_forms`, `site_form_entries` | a form (fields, the office that receives it) and what visitors sent. Entries are personal data: erased with the rest, kept out of audit text |
| `themes`, `theme_files`, `theme_versions` | a theme (name, licence, active, `parent_id` for child themes), its files, and each save as a version. Installation-wide |
| `site_settings` | which theme is live, the allowed script sources, the fallback switch |

Public events come from the calendar: a meeting is public only when its record says so, and only title, date, time and place leave the private model.

## Services (`src/modules/site`)
Each checks its permission itself, takes the body, does the change and the audit entry in one transaction, and locks the page before reading what decides. Screens and a later mobile API call the same services (#132).
- Pure, no database: `headers.ts` (the sandbox header, the members' header, the same-site check), `blocks.ts` (the block schema, validation and the plain-text and HTML output of a block list), later `liquid.ts` (render over a published-data object).
- `pages`: `createPage`, `saveDraft` (new version), `publish` (sets `published_version_id`), `restoreVersion`, `movePage`, `listPages`, `getPage`, `getPublishedPage(body, slug)` (no permission: returns only published data).
- `menus`, `posts`, `media` (`addMedia` requires alt text), `forms` (`submitForm` has no permission but is rate-limited and ignores any session; `listEntries` needs `site.forms`).
- `themes`: `installTheme`, `saveThemeFile` (version each save), `activateTheme`, `restoreThemeVersion`, `previewToken`. A failing template falls back to the built-in layout.

## Screens
Public: `/` and `/<slug>` for the lodge and a path prefix for the chapter, `/news`, `/news/<slug>`, `/events`, `/contact`, the 404. Public files and theme files under `/site-files/`, always with the sandbox header and `nosniff`. Members' area (the one Akrogon design, usable without JavaScript): Website section with pages (list, edit as an ordered block list with ordinary forms, versions, publish), menus, news, media, forms and entries; Themes (installation-wide: list, code editor, versions, preview in its own tab, restore). The first editor is the plain ordered block list, which is the fallback in architecture.md; Puck replaces it only if step 0 passes.

## Permissions per body
New body permissions, given by office rows and never by a verified email; none is added to the Administrator office's written list except `site.theme_code` (and a test makes us choose, as it does for every permission).

| Permission | Scope | Default holders |
|---|---|---|
| `site.edit` | body | Secretary (Scribe E.) and, if the lodge wants, the Master; edit drafts, menus, news, media |
| `site.publish` | body | Secretary (Scribe E.), Master (First Principal); publishing is a separate act |
| `site.forms` | body | Secretary (Scribe E.); reads entries of the body's forms (personal data) |
| `site.theme_code` | installation | Administrator office only, after a recent sign-in code; installs and edits themes and Liquid code. A body officer does not hold it, because themes affect both bodies |
| `site.theme_choose` | installation | Administrator office; picks the live theme |

A member of both bodies acts individually in each. Reading published pages needs no permission. The Administrator office, which looks after the website but sees no members' data, gets `site.theme_code` and `site.theme_choose` and no page permission unless the owner wants it (question 3).

## Order of steps (small pull requests into `Development`)
0. **Page-builder accessibility test** (written, not run): `docs/research/page-builder-a11y/PROTOCOL.md`, a keyboard-and-screen-reader checklist and a pass rule, to run against Puck in a scratch folder. Pass means build a page with the keyboard only, move a block without dragging, hear every control named. If it fails, step 5 uses the ordered list and Puck is dropped from architecture.md.
1. **Headers and blocks, pure code** (built): `src/modules/site/headers.ts` and `blocks.ts` with unit tests.
2. Wire the headers: COOP on every non-public page in `src/proxy.ts`; the stricter same-site check beside the Server Action guard; a test on the built release (heavy job, later). Re-run the sandbox experiment against the real header (Chromium, WebKit, Firefox, and iPhone and Android by a person).
3. Tables and migrations for pages and versions, permissions `site.edit` and `site.publish`, services `pages`, database tests.
4. Public rendering of a page in the built-in layout with the sandbox header; members' screens for pages (ordered block list).
5. Menus, media (public, alt text), news, events from the calendar.
6. Forms and entries, rate limit, entries erased with a person.
7. Theme tables, the Liquid engine over published data, two contrasting themes, fallback layout.
8. Code editor with versions, preview, restore; `site.theme_code` with a recent sign-in code.
9. WordPress block theme import prototype, then decide how far to go.
10. The other eight themes, starter kit and developer guide.

## Questions for the owner (with a recommended default)
1. **Phase 2 milestone gate.** The office-sections plan says no Phase 3 code before the Phase 2 milestone passes on a real host. Recommended: steps 0 and 1 are exempt (research and pure code), and steps 2 onwards wait for the gate.
2. **Order against the Secretary's tools.** That plan recommends Phase 3 after S5. Recommended: yes, keep step 0 and 1 now and the rest after S5.
3. **Does the Administrator office edit pages?** Recommended: no, only themes; pages belong to the Secretary and Master, so the office stays out of the lodge's words.
4. **One site or two?** Recommended: one site, one theme, with the chapter's pages under its own path and menu; a second address only for WordPress itself.
5. **Page editor.** Recommended: the ordered block list first (keyboard-safe, no dependency); Puck only if step 0 passes.
6. **Public events.** Recommended: a meeting is private unless the Secretary marks it public, and then only title, date, time and place show.
7. **Contact form.** Recommended: entries kept 12 months, then deleted by a job, and the receiving office is chosen per form.
8. **Theme scripts.** Recommended: off by default even if every browser passes, with an Administrator switch, because a lodge cannot judge a script.
9. **Browsers.** The experiment ran Firefox once on GitHub and never on iPhone or Android. Someone must open the preview in real Safari. Until then theme scripts are *Planned*, not *Tested*.
