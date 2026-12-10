# The shared parts of the pages: which one to use for what

For anyone building a screen of the members' area, setup, sign-in or maintenance. The parts are in `src/app/_ui/`. Their look is in one file, `src/app/_ui/ui.css`, and is the same in every installation: a lodge changes only the text of its name, never a colour, font or logo (the public website has its own themes and never loads this file; this file never loads a theme). Do not write a style attribute, a second stylesheet or a new class for a look that a part gives. The status of each part is in the last column: **seen** means looked at in a real browser; **not run** means written and type-checked only.

One example of each part, for the Administrator, is the page `/design` (`src/app/(members)/design/page.tsx`). It is not in the menu and saves nothing.

## What to use

| You need | Use | File | Rules | Status |
|---|---|---|---|---|
| A page of the members' area | `PageHeading` first; the layout of the `(members)` group draws the menu once (no `loading.tsx`: a loading boundary streams the page hidden and reveals it by script, so without JavaScript it never appears, and Passenger buffers the stream anyway) | `(members)/layout.tsx`, `Shell.tsx`, `Menu.tsx`, `parts.tsx` | One h1, from `PageHeading`, which also names the tab and takes the focus after a move; the menu finds the current item from the address. A person who may not see the page gets `SignedOut` inside the same frame. A page never writes its own `<main>`, `metadata` or title | seen |
| A page with no menu (sign-in, maintenance, host checks) | `<Solo title>`; `narrow` for a card | `Solo.tsx` | One column, no reading of the person | seen |
| A block with a title | `Sheet` | `parts.tsx` | Content on a white sheet, never bare on the floor | seen |
| A list of things with a state | `Rows` and `Row` | `parts.tsx` | The state is a word, never only a colour | seen |
| A table | `DataTable` | `parts.tsx` | Scrolls inside its own box; first and last columns do not wrap | seen |
| Nothing to show | `Empty` | `parts.tsx` | Says why and what to do next | seen |
| A message | `Notice` (tone, label word) | `parts.tsx` | A bar of colour and a bold word, so colour is never the only signal. `role="alert"` only for a result the person waits for | seen |
| A text box, a select, a text area | `Field` around the control | `parts.tsx` | The label by `for`, the hint and the error are separate elements tied to the control (`aria-describedby`, `aria-invalid`). Give an `id` if the page names the ids | seen |
| A button that does something slow | `ActionButton` inside the form | `ActionButton.tsx` | Its own label changes, a spinner, `aria-disabled` (never `disabled`), a second press ignored, a status that exists before its text, the "website may have been asleep" sentence after a few seconds | not run |
| A form whose action answers (save, add, end, mark read) | `ActionForm` with a Server Action that returns `Answer` and is written with `answering(area, messages, work)` | `ActionForm.tsx`, `answer.ts` | One form for every act: it says what happened where the person is looking, can close its `Dialog` (`closes`), refresh named parts (`then`), offer Undo, and shows a link to sign in again when the answer says so. The action never calls `redirect()`; `answering` turns the errors it knows into the words of `messages` and logs only the error code | seen |
| A day or a time | `dayIn`, `dateTimeIn`, `longDay`, `clockIn` from `src/platform/zone.ts` with `lodgeZone()` | `zone.ts`, `modules/lodge/zone.ts` | Always the lodge's time zone (a setting), never the server's or the browser's; a due date is a calendar day (`calendarDay`). Time shown with its zone name | seen |
| What counts as done (scheduled work running, email set up, the name of the usual-offices act) | `platform/readiness.ts` | `readiness.ts` | Home, Settings and the last page of setup all read it, so they never disagree | seen |
| A sentence about a recorded change | `sentence`, `changeLine` in `app/(members)/audit/words.ts` | `words.ts` | The one list for the history of the lodge and of one office | seen |
| A destructive entry point | `Confirm`, or `Dialog` when the person must type something | `parts.tsx`, `Dialog.tsx` | The danger button names the act ("Restore this backup") | seen / not run |
| A window over the page (add, assign, confirm) | `Dialog` | `Dialog.tsx` | Native `<dialog>`: the page behind is inert, Tab stays inside, Escape closes, focus returns to the opener. Mark the first box `data-first` (for a pure confirmation, the Cancel button). The opener is a link to `?dialog=ID` (give `href` the page's other parameters too): pass `open={searchParams.dialog === id}` so the page works without JavaScript | not run |
| A short confirmation, with Undo | `toast({ text, undo })` from client code | `toast.ts`, `Toasts.tsx` | A message without Undo stays 10 seconds, never while hovered (mouse), focused or in a hidden tab. One with Undo never leaves by itself. Undo and Dismiss have names of their own ("Undo: Order the wreaths…"); after either, the focus goes back to where it was, else to the main part. It is said once, with "Undo is available". At most three. **Every undoable act also has a permanent way back on the page** (unticking the box, an edit link): the toast is never the only way back | not run |
| Something to say that has no visible message | `say(text, urgent?)` | `say.ts` | Goes into the two live regions that Shell and Solo draw. Never create a new `role="alert"` per message. If a message is visible beside the control, make that the live region | not run |
| A list of steps | `Stepper` | `Stepper.tsx` | `aria-current="step"`, "Step n of m" for a screen reader. The setup frame already uses it. Use it for the update and maintenance steps | seen (setup) |
| A form that may have unsaved changes | `SaveBar form="ID"` beside the form | `SaveBar.tsx` | Appears when a value differs from what was drawn; says how many; Save and Undo changes. The form keeps its own Save button | not run |
| Rows that can be searched or filtered | `FilterBar target="LIST-ID"`, rows with `data-text` (and `data-group`) | `FilterBar.tsx` | A real GET form (`?q`, `?group`), so the page must also filter on the server. Says a count, never the list. Never a filter that is only a coloured chip. For a short list the page draws every row and puts `hidden` on those the address filters out, so Clear can bring them back; a long list is filtered on the server and the bar is only a form | not run |
| Following a backup, an update or a restore | `StatusPoll url` | `StatusPoll.tsx`, `poll.ts` | Asks a status address (JSON `phase`, `step`, `of`, `done`, `failed`) every 2 seconds, 3 for an update, 10 after a minute, only while the tab is visible. Words change only when the phase does. Put a `<noscript>` meta refresh beside it only on a page whose state ends the poll, never on one that stays the same. Never reload the page to follow progress | not run |
| Sign-in or a code | `SignInSteps` | `sign-in/steps.tsx` | Two steps in one card; do not build another | seen |
| Who is online | `Presence` (the pill, drawn by `Shell` when the layout gives it a list) and the page `/online` | `Presence.tsx`, `modules/presence/`, `api/presence/route.ts` | A link to `/online` without script, a button that opens the list with it. Asks `/api/presence` (POST, same origin, the service checks the session and an ordinary office) every 15 s while the tab is visible; a beacon on `pagehide` and sign-out drop the person at once. Only the last contact is stored (`presence`, one row a person, written at most once in 10 s); online means under a minute old. By office, never an address; never yourself; "Appear offline" is on Your sessions. The Administrator office alone sees no list. Names and the by-body rule wait for #113 | not run |
| Motion | The tokens `--t-fast` 150 ms, `--t-base` 200 ms, `--t-slow` 300 ms, `--ease` | `ui.css` | Only under `@media (prefers-reduced-motion:no-preference)`. Allowed: press feedback, a fold opening, a window or message appearing, a moved row. Not allowed: loops, parallax, motion at page load. The default is still | seen |
| The two looks | `data-look="full"` or `"original"` on the `html` element, set from the database for each request, so it is right in the first HTML. Only tokens differ (`:root,[data-look=full]` and the `[data-look=original]` blocks in `ui.css`), in light and dark. The settings page shows a small floor of each look, drawn with the real colours: `<span class="floor pic" data-look=...>`. Where the database cannot be read, or takes over a second, the page is Lodge room. The two pages the proxy writes itself are always Lodge room. | `ui.css`, `modules/lodge/service.ts` (`currentLook`) | Not a theme: two fixed values, no colour, code or file is stored. `ui.css` stays under 64 KB (one file, read once; raised from 48 KB on 9 December 2026 for the calendar, who is online and the update screens) | not run |

## Rules for every screen

- Every enhancement is on top of a plain form that works without JavaScript. A test that finds a form by its button's text keeps working: keep the names ("Mark done: title", "Sign out").
- A button says the act. A message names the field and the way out. No file names, class names, record ids or error codes on the screen except in a fold for support.
- Targets are 44 px. Text and state in words. Contrast comes from the tokens; a new pair of colours is added to `tests/ui-contrast.test.mjs`.
- Never move the focus except where a part does it (a new step, a dialog, an error at its box, a result).
- A refresh of a page by `<noscript>` meta refresh is allowed only on a page whose state ends it, every 20 seconds or more, with a link beside it to stop.
- Hiding a link or a button is not authorisation: every service checks its own permission.

## The menu

`src/modules/offices/menu.ts` is the only place that decides which links exist. A person sees the union of what all their offices allow, as holder or as deputy, each link once, in the order of the table. To add a page, add one line to `ITEMS` with an existing permission and a section; a section with no visible link is not shown. "Offices" is behind `offices.view`. "Your offices" has one link for each office the person holds whose seat gives `tasks.manage` (its page lists its tasks); the label is the office's own name from the data. No name of an office is ever written in code. The menu is display only.

## Not tested with screen readers

NVDA, JAWS and VoiceOver have not been used on any of this. The parts follow the patterns (native `dialog`, `details`, `progress`, live regions that exist before their text, focus placed by hand) and were checked by reading and with the keyboard in Chrome; what a screen reader says is unverified.

## Open

Switch, number stepper, segmented choice, password with a Show button, inline checking while typing, the command and search box, editing in place, and a combobox to find a person are described in the accessibility review but not built. Build one when the first screen needs it, here, with a test.
