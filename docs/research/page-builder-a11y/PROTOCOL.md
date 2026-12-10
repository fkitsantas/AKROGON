# Page-builder accessibility test (step 0 of plan-website.md, #157, risk R16)

**Status: written, NOT run.** It needs a browser and a screen reader, so it waits for the heavy slot and a person. Throwaway: nothing here is part of Akrogon, and nothing is added to `package.json`.

Question: can a person who uses only a keyboard, or a screen reader, build and publish a page with Puck, which would sit behind Akrogon's own block schema (`src/modules/site/blocks.ts`)? WCAG 2.2 AA is the target (docs/product-requirements.md): every drag action needs a keyboard alternative (2.1.1, 2.5.7).

## Setup
Scratch folder outside the repository: `npm create` a small Vite React app, add the current `@puckeditor/core` (or `@measured/puck`), configure the seven block types of `blocks.ts` (heading, text, list, quote, image with alt, button, divider). Serve over HTTP on the Mac. Browsers: Chrome and Safari. Screen readers: VoiceOver (Safari) and, by a person, NVDA with Firefox or Chrome.

## Tests (each is pass or fail, recorded with the version of the browser, reader and Puck)
1. **Reach.** From the address bar, Tab alone reaches every control in the editor, in a sensible order, and leaves no keyboard trap (2.1.1, 2.1.2). Focus is always visible (2.4.7, 2.4.11).
2. **Add.** Without a mouse: add a heading, a text, an image and a button to an empty page.
3. **Move.** Without dragging: move the third block to the top and the first to the bottom. Puck must offer keys or buttons (2.5.7). If it only offers a drag handle, this fails.
4. **Edit and delete.** Change each block's fields, delete one, undo it.
5. **Names.** Every control, field and block has an accessible name and role; the alt-text field is announced as required; errors are announced (4.1.2, 3.3.1). Check with the browser's accessibility tree and with VoiceOver.
6. **Live changes.** Adding, moving and deleting are announced (4.1.3).
7. **Zoom and contrast.** At 200 per cent and at 320 px width nothing is lost; text contrast 4.5:1 (1.4.3, 1.4.4, 1.4.10).
8. **No JavaScript.** Akrogon's screens work without JavaScript; Puck cannot. Record that the plain ordered-block-list form (the fallback) must exist whatever the result.
9. **Automated.** axe-core on the editor page: zero serious or critical violations.

## Rule
Puck is used only if tests 1 to 6 and 9 pass in both browsers and VoiceOver. If any fails, the page editor is the ordered block list with ordinary forms (a list of blocks, each with its fields, and Up, Down, Add and Delete buttons), and architecture.md says so. Either way the block schema and the stored JSON are the same, so the editor can change later.
