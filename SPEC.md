# renderer-diff: specification

A Gerrit 3.15 web UI plugin that adds a rich diff for AsciiDoc files, and
renders the Mermaid diagrams of the rich diff of Markdown and AsciiDoc
files.

## Goals

- In the diff view of an AsciiDoc file, show the rich diff that Gerrit 3.15
  shows for Markdown files: the base and the revision rendered side by side
  (or in one column in the unified view), with the changed blocks and words
  highlighted, and the comments in their blocks.
- Render Mermaid diagrams in each rich diff: of Markdown files (Gerrit) and
  of AsciiDoc files (the plugin).

## Out of scope

- A rich diff of AsciiDoc files in the file list of the change page. The
  file list has no plugin endpoint next to its diffs.
- Includes of AsciiDoc files.

## The rich diff of Gerrit 3.15

Gerrit 3.15 renders the rich diff of a Markdown file with the element
`gr-diff-markdown-viewer`. The diff view shows it in place of `gr-diff-host`
while its property `showRichMarkdown` is true and the file is Markdown. The
property stays while the reviewer goes from file to file, and the page
reload resets it.

The viewer:

- rebuilds the two sides of the file from its `diff` property (the diff
  data), parses each side with marked, and aligns the blocks
  (`recomputeAlignedRows`, called when `diff` changes);
- stores the rows in `alignedRows`, each row with a status (`unchanged`,
  `added`, `deleted` or `modified`), a Lit value for each side (`leftHtml`,
  `rightHtml`), and the first and last line of each side (inclusive);
- finds the comment threads of the file from the comments model, with its
  `path` and `patchRange` properties, and attaches each thread to the row
  that holds its line;
- creates a draft on the first line of a row (the **Comment** button, the
  `c` key, a text selection), and follows the diff view mode (side by side
  or unified).

This element is not a plugin API. Gerrit can change it in any release: run
the browser test before each Gerrit upgrade.

## Gerrit integration

| Hook | Use |
|---|---|
| `customElements.get('gr-diff-markdown-viewer')` | The class that the AsciiDoc viewer extends, and whose `updated` method the plugin wraps to render the diagrams. |
| `diff-content` endpoint | The element `renderer-diff-content`, after `gr-diff-host`. Gerrit gives it `gr-diff-host` as `content`. |
| `sidebarTrigger` endpoint | The **Rich diff** button of AsciiDoc files, `renderer-diff-toggle`. It is the only endpoint in the diff header. The button opens no sidebar. |
| `showRichMarkdown` of `gr-diff-view` | The rich diff mode. The plugin reads it and sets it, so that Markdown and AsciiDoc files share one mode. |
| `diff-changed` event of `gr-diff-host` | A new diff: another file, another patch range. |

### The AsciiDoc viewer

`renderer-diff-asciidoc-viewer` extends `gr-diff-markdown-viewer` and
overrides `recomputeAlignedRows` only. It computes the rows of an AsciiDoc
file (see "Rows") and sets `alignedRows`. The rendering, the comments, the
view modes and the styles stay those of Gerrit. The plugin adds styles for
the classes of Asciidoctor (admonitions, titles, example and sidebar
blocks, and others).

The rows hold DOM elements instead of Lit templates. Lit renders an element
as it is. The plugin does not depend on the Lit version of Gerrit.

Asciidoctor is asynchronous, so `recomputeAlignedRows` starts the
computation and returns. The viewer shows "Loading…" until the rows are
ready. Only the last computation sets its rows: the diff can change while
Asciidoctor runs.

The diff view creates a comment with the `c` key: in the viewer for a
Markdown file, at the cursor of the source diff for other files. The
AsciiDoc viewer hides the source diff, so it takes the key first (a
capture listener on `window`) and creates the comment itself, as the viewer
of Gerrit does.

A link to `#id` in the file scrolls to the element with this id on the same
side. Without this, the browser would change the URL of the Gerrit page.

### Showing the viewer

`renderer-diff-content` shows the AsciiDoc viewer if the file is AsciiDoc
(path ends with `.adoc` or `.asciidoc`, case-insensitive) and
`showRichMarkdown` is true. It then hides `gr-diff-host` with an inline
style, and gives the viewer the `path`, the `patchRange` and the `diff` of
`gr-diff-host`. It checks again on each `diff-changed` event, and when the
button switches the mode.

The **Rich diff** button saves the drafts that the reviewer is writing
(`autoSaveDrafts` of the viewer or of `gr-diff-host`), as the button of
Gerrit does, then switches `showRichMarkdown`.

`gr-diff-host` stays in the page while hidden, with its comment threads.
The diff view sets its threads on each change of the comments, so the
plugin cannot remove them. A hidden thread cannot take the focus, and its
draft saves nothing while its text is empty.

### The sidebar of earlier versions

Before Gerrit 3.15, the plugin showed the rendered file in the diff page
sidebar. Gerrit keeps the open sidebar in the user preference
`diff_page_sidebar`, and would show an empty sidebar. When the button sees
that this sidebar is open, it closes it with the `onTrigger` function of
the endpoint, which updates the preference.

## Rows

The rows come from the diff data, as in the viewer of Gerrit: the `ab`
lines are on both sides, the `a` lines on the base side, and the `b` lines
on the revision side. Gerrit sends no content for the lines that it skips in
a huge file: these lines are empty.

### Blocks

Each side renders with Asciidoctor (see "AsciiDoc"), and splits into
blocks:

- the document title, with the header lines under it (attributes, author),
  up to the first block;
- each section title, from the section start to its first block
  (`data-title-end`);
- each block of the preamble and of the sections. A block in a block (a
  paragraph in a NOTE) stays in its outer block, as a Markdown list stays
  one block in the rich diff of Gerrit.

A block spans from its first line to the start of the next block. A
passthrough block (`++++`) copies its HTML without a wrapper element, so
this HTML has no lines. It takes the lines between the blocks around it.
The table of contents and the footnotes are not blocks: Asciidoctor builds
them from the whole document.

The kind of a block is `heading` for a title, `table` for a table, and else
the first class of its element (`paragraph`, `ulist`, `listingblock`, and
so on).

### Alignment

The rules follow the viewer of Gerrit, so that both rich diffs pair and
highlight the same kind of changes.

1. A shortest edit script (Myers) on the source text of the blocks gives
   the unchanged blocks.
2. Between two unchanged blocks, a removed and an added block pair as a
   modified block if they have the same kind and if the distance of their
   words is at most 0.6. A dynamic program finds the pairs with the highest
   total score, in order. If each side has only one block there, they pair
   at any distance. The other blocks are removed or added.

The distance of two word lists is 0 for the same words and 1 for no common
word. It ignores white space, and the punctuation if both lists have words.
If one list extends the other (at least 3 common words, and at most 40% of
the shorter list differs), the distance is low.

### Highlights

In a modified block:

- The words that differ get `<del class="diff-highlight-del">` on the base
  side and `<ins class="diff-highlight-add">` on the revision side. Any
  white space matches any white space, so a paragraph that wraps at other
  words has no highlight. If the distance is above 0.6, all words differ.
- A list item or a table row whose text all changed gets the class of the
  viewer of Gerrit (`diff-list-item-add`, `diff-table-row-del`, and so on).
- A listing or a literal block that holds only text gets a line diff, as a
  code block in the viewer of Gerrit: the changed lines pair, a pair gets
  `diff-code-line-del` and `diff-code-line-add` with the changed words, and
  a removed or added line gets a full highlight.

The highlights work on the rendered HTML: the plugin splits the text nodes,
so the elements of the block stay.

## AsciiDoc

- Renderer: Asciidoctor.js 4, with `safe: 'secure'`. Includes do not
  resolve. The document title shows (`showtitle`).
- Asciidoctor logs the problems of the file to the console as errors. The
  plugin sets a null logger.
- The browser build of Asciidoctor imports `node:fs` and `node:path` on
  first use, and falls back to the browser mode if the import fails. The
  build aliases them to a module that throws, so that the browser does not
  try to load them as URLs.
- Passthrough blocks (`++++`) and `pass:[]` copy raw HTML to the output, so
  DOMPurify sanitizes the output. Besides its defaults (no scripts, no event
  handlers), the configuration removes SVG and MathML, form elements,
  `<style>`, media elements, and the `style`, `srcset`, `poster` and
  `background` attributes. A file cannot show a form that sends what the
  reviewer types to another host, or restyle the page.
- The sanitizer also removes the attributes and the classes that the plugin
  and the viewer of Gerrit use: the line attributes, `data-side`,
  `data-line`, and the classes that start with `diff-`, `unified-`,
  `cell-`, `add-comment`, `selection-` or `rd-`. A file cannot fake a line,
  a diff cell, a highlight or a diagram.
- A file that another page includes often has conditional directives
  (`ifdef`, `ifndef`, `ifeval`) on attributes that this page sets. The
  plugin cannot know these attributes. So before the conversion, it
  removes the directive lines, and the rich diff shows the lines of each
  branch. A one-line `ifdef` or `ifndef` keeps its text. The plugin maps
  the line numbers of Asciidoctor back to the lines of the file.
- With `sourcemap: true`, Asciidoctor gives the start line of each block
  (its delimiter or first content line). The block title, attribute list
  and anchor lines just above it belong to the block. A block ends where
  the next block that it does not contain starts. The plugin adds the lines
  as a role (`rd-<random token>-START-END`, and `rd-<token>-title-END` for a
  section), and changes these classes into attributes after sanitizing.
- The HTML converter gives no class to a table row, so the plugin sets the
  line attributes of each `<tr>` after sanitizing. A row starts at the line
  of its first cell and ends where the next row starts. The last row ends
  with the table. In a CSV or DSV table, Asciidoctor gives the first cell
  of a row the line of the previous row. These tables keep one range.
- An image loads only from a `data:` URI (PNG, JPEG, GIF, WebP). A request
  to a URL would tell its host who opens the change. A request to the
  Gerrit host, or a relative path that resolves against the Gerrit page,
  carries the session cookie. For other images, the rich diff shows the alt
  text, as a link for an `http(s)` URL.
- Asciidoctor adds about 360 KB to the bundle (100 KB gzipped). A dynamic
  `import()` runs its code only when a reviewer opens the rich diff of an
  AsciiDoc file.

## Mermaid

- Diagram blocks: Markdown fences with the info string `mermaid`
  (`code.language-mermaid` in the viewer of Gerrit), AsciiDoc
  `[source,mermaid]` blocks, and AsciiDoc `[mermaid]` blocks. Asciidoctor
  drops the `[mermaid]` style from the HTML, so the plugin adds it as a
  role.
- The plugin wraps the `updated` method of `gr-diff-markdown-viewer`, so
  that it finds the diagram blocks after each update of a rich diff, also
  of the AsciiDoc viewer, which extends it.
- The viewer renders its rows with Lit. The plugin adds its element before
  the `<pre>` of a block and hides the `<pre>`, but never moves or removes
  an element of Lit. When Lit renders another source in a row, or another
  kind of block, the plugin finds the change on the next update. It then
  removes its element and renders the new diagram.
- A diagram loads its frame when its block comes within 1000 px of the
  window (`IntersectionObserver`): each frame runs its own copy of Mermaid,
  about 0.3 s and 8 MB.
- When the diagram renders, it replaces the `<pre>`. **Show source** shows
  the `<pre>` again, with the highlights of the changed lines. If Mermaid
  cannot load or cannot parse the diagram, the `<pre>` stays, with an error
  message above it.
- Mermaid is about 5 MB (1.5 MB gzipped). It is a separate file,
  `mermaid.min.js`, in the `static/` directory of the Gerrit site, which
  Gerrit serves at `/static/`. It never runs on the Gerrit page. When a
  rich diff shows a diagram, the plugin fetches it once as text. A
  sandboxed frame (see below) has an opaque origin, which the browser HTTP
  cache does not serve, so the plugin puts the text inline in each frame.
  It refuses a text that contains `<script` or `</script`, which would end
  the inline element.
- Mermaid lets HTML in labels through (remote images, forms), and it
  renders into the document to measure the diagram. So each diagram renders
  in its own iframe, with `sandbox="allow-scripts"`: an opaque origin
  without access to the Gerrit page or its cookies, no form submission, and
  no navigation of the page. A Content-Security-Policy in the frame allows
  only the scripts with its nonce, and `data:` images and fonts: the frame
  makes no request.
- Configuration: `securityLevel: 'strict'` (no click handlers, sanitized
  labels). The `secure` list stops a diagram from changing the security
  settings or the CSS with an init directive. The theme is `dark` if Gerrit
  shows its dark theme (`html.darkTheme`), else `default`.
- In the frame, the links of the diagram lose their `href`. A Mermaid
  `click ... href` link would load another page in the frame, inside the
  Gerrit page, and the frame CSP does not apply to that page.
- Other defenses against a page in the frame:
  - The frame has `pointer-events: none` and `tabindex="-1"`. A diagram
    has nothing to click, and a click is the way to load another page.
  - Each message carries a random key for the frame. A page that the frame
    loads does not know it, so it cannot resize the frame or send an error.
  - The plugin counts the `load` events of the frame. The frame loads its
    own document once. On another load, the plugin replaces the frame with
    the message "the diagram tried to load another page". A page that never
    finishes loading does not fire `load`, so this is a fallback only.
- The frame stays rendered, with a height of 0, until Mermaid is done:
  Mermaid measures text, which fails in a frame with `display: none` in
  some browsers.
- The frame sends its height with `postMessage`. The plugin has one
  `message` listener, which finds the frame from the window that sent the
  message.

## Build

- TypeScript and Lit, without decorators.
- esbuild bundles everything except Mermaid into one file:
  `dist/renderer-diff.js`. `node:fs` and `node:path` resolve to
  `src/node-stub.ts`. The other `node:*` imports are external: the browser
  never runs them.
- The build copies `mermaid.min.js` from the pinned `mermaid` package to
  `dist/`.
- Gerrit takes the plugin name from the file name.
- Install: copy `dist/renderer-diff.js` to `$site_path/plugins/` and
  `dist/mermaid.min.js` to `$site_path/static/`.

## Tests

- Unit tests (vitest): the sequence diff, the word distance and the
  pairing; the line attributes and the sanitizer of the AsciiDoc renderer;
  the blocks and the rows of AsciiDoc files, with their highlights; the
  life of a Mermaid diagram in a rich diff (render, keep, render again,
  error).
- Browser test (`e2e/run.sh`): a temporary Gerrit site in development
  mode, a change with AsciiDoc and Markdown files (with Mermaid diagrams)
  in several patchsets, and checks in headless Chromium (playwright-core):
  the rows and highlights, the comments, the navigation between files, the
  unified view, a new and a deleted file, the diagrams in both rich diffs
  and in the file list, the requests of hostile files, and the sidebar of
  earlier versions. Run it after each Gerrit upgrade.
