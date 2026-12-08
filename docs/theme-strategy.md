# Theme strategy

**Status: direction set by the project owner on 7 December 2026; the design below is proposed. Built in Phase 3.**

## Direction

Public website themes work like WordPress: the lodge can change the code and the CSS, install themes, and ideally bring themes from WordPress. This covers **the public website only**. Setup, sign-in, the members' area, office workspaces and administration have one design, Akrogon's own, the same in every installation: no colours, logo or style per lodge (owner's decision, 8 December 2026). There are two exceptions, both choices between looks that Akrogon itself provides: *Full colour* or *Original*, and how blue and red meet where an installation serves a lodge and its chapter. See [the design](research/craft-and-royal-arch-design.md).

## Design: editable template themes

A theme is a folder or zip that can be edited inside Akrogon and needs no build step:

```
theme.json      name, version, licence, design settings, menus, options
templates/      home, page, news, event, contact, 404
parts/          header, footer, navigation
blocks/         how each content block is drawn
assets/         CSS, browser JavaScript, fonts, images
```

Templates are HTML with **Liquid** tags (LiquidJS, MIT, plain JavaScript), for example `{{ lodge.name }}` and `{% for event in events %}`. Lodges can change the structure as well as the colours.

- **Why not PHP or React?** The release is prebuilt and runs on Node. A lodge cannot compile React, and Node cannot run PHP.
- **Child themes:** edits are saved over the original, as in WordPress, so a theme update does not erase them.
- **Safety:** every save is versioned. Preview comes before publishing, and one click restores the last working version. If a template fails, visitors see a plain built-in layout.
- The ten built-in themes use exactly this format.

## Security

Theme code is trusted to about the same degree as a WordPress theme. The design limits what a bad one can reach.

1. **Templates receive only published data.** There is no database, file or network access from a template, and no custom tag that gives any. LiquidJS says its limits are ["cooperative safeguards, not strict runtime isolation"](https://liquidjs.com/tutorials/security-model.html), so a hostile template could still slow or crash the site. Only people with `themes.edit_code` can install or edit one, after a recent sign-in code, and it is audited.
2. **Theme JavaScript runs in visitors' browsers, on the same address as the members' area.** The project owner decided on 7 December 2026 that a lodge uses one address for everything, such as `lodge.org.uk` with the members' area at `lodge.org.uk/members`. Without protection, a theme script could then act as a signed-in officer. The protection is a **browser sandbox on every public page**:
   - Themed pages and theme files are sent with a `Content-Security-Policy: sandbox` header that allows scripts, forms and links but **not** `allow-same-origin`. The browser then treats the page as a stranger to the rest of the site: its scripts cannot read members' pages or send requests as the signed-in user.
   - Sign-in, members', office, setup and administration pages are never themed, load no theme files and cannot be framed.
   - Every change made in the members' area checks that the request came from the site itself. A sandboxed page reports its origin as `null` and is refused.
   - Public forms use their own endpoint, which ignores any signed-in session.
   - Theme previews and the code editor's preview use the same sandbox.
3. A content security policy blocks outside scripts unless an Administrator allows a named source.

**What this costs theme authors:** theme scripts cannot use cookies or browser storage, and some third-party widgets will not work. Fonts and script modules need a cross-origin header, which Akrogon adds to theme files.

**What it does not stop:** a malicious theme can still show a fake sign-in form. Login codes work only in the browser that asked for them, which limits the damage, and only trusted people can install themes.

**Status: designed, not tested.** Phase 3 starts by proving it in Chrome, Safari and Firefox with a deliberately hostile theme. **If any browser fails, custom theme scripts stay switched off**; templates and CSS are unaffected.

## WordPress themes

WordPress has two kinds of theme, and they differ greatly here.

| Kind | Made of | In Akrogon |
|---|---|---|
| **Block theme** | [`theme.json`, HTML templates and parts, CSS, plus PHP patterns and `functions.php`](https://developer.wordpress.org/themes/core-concepts/theme-structure/) | **Import, with a report.** Design settings, CSS, fonts, images, templates and parts are converted. PHP is never run |
| **Classic theme** | Mostly PHP | **Cannot be imported.** It only works inside WordPress |

Importing will not give an identical copy. Template blocks that WordPress fills in with PHP need an Akrogon equivalent; the common ones (site title, logo, navigation, latest posts) can be mapped, and the rest are listed in the import report for the lodge to replace. Plugins do not carry over.

**This importer is a prototype task at the start of Phase 3**, tried on several popular block themes before it is promised to anyone.

Directory themes must be [GPL-compatible](https://make.wordpress.org/themes/handbook/review/required/). An imported theme keeps its licence and credits. Whether a particular theme can be redistributed with Akrogon is checked per theme.

### When a lodge wants a WordPress theme exactly as it is

Run WordPress itself as the public website, with Akrogon installed separately. Every WordPress theme then works, at the cost of a second system to update and secure. This is the **only** case that needs a second address, because WordPress pages cannot be put in Akrogon's sandbox. It is an optional extra that a lodge can choose, not part of the normal setup.

## Order of work in Phase 3

1. Sandbox proof with a hostile theme in the main browsers.
2. Template engine, published-data model and two contrasting themes.
3. Code editor with versions, preview and restore.
4. WordPress block theme import prototype, then decide how far to take it.
5. The other eight themes, starter kit and theme developer guide.
