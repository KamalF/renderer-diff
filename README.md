# renderer-diff

A Gerrit 3.15 plugin that adds a rich diff for AsciiDoc files, and Mermaid
diagrams to the rich diff of Markdown and AsciiDoc files.

Gerrit 3.15 shows a rich diff for Markdown files: the base and the revision
rendered side by side, with the changed blocks and words highlighted, and
comments on the blocks. The plugin gives AsciiDoc files the same view, with
the viewer of Gerrit, and renders the Mermaid diagrams of both.

## Installation

```sh
npm install
npm run build
cp dist/renderer-diff.js "$site_path/plugins/"
cp dist/mermaid.min.js "$site_path/static/"
```

Gerrit loads the plugin without a restart (by default within a minute).
`mermaid.min.js` (5 MB) is needed only for Mermaid diagrams. The plugin
loads it from `/static/` when a rich diff shows a diagram.

The plugin needs Gerrit 3.15 or later. On an earlier version, it does
nothing.

## Usage

1. Open the diff of a `.adoc` or `.asciidoc` file.
2. Click **Rich diff** in the diff header.

The rich diff replaces the source diff. **Source diff** brings it back. The
mode is the one of Markdown files: it stays while you go from file to file
in the diff view, until you reload the page.

In the rich diff:

- Each block (title, paragraph, list, table, code block, admonition) is a
  row. A changed block shows its base version on the left and its new
  version on the right, with the changed words highlighted. An added or a
  removed block has an empty cell on the other side.
- Hover a block and click **Comment**, or press `c`, to comment on its first
  line. Select text in a block and click **Comment** to comment on that
  block. The comments of the source diff show in their blocks.
- The diff view setting (side by side or unified) applies.
- A cross reference (`<<id>>`) scrolls to its target on the same side.

Mermaid diagrams render in the rich diff of AsciiDoc files (`[mermaid]` and
`[source,mermaid]` blocks) and of Markdown files (a code fence with
`mermaid`), in the diff view and in the file list of the change page. A
changed diagram shows its two versions side by side. **Show source** shows
the code of the diagram, with the changed lines highlighted.

## Limits

- The change page has no rich diff for AsciiDoc files: Gerrit gives a
  plugin no place in its file list. Mermaid diagrams render in the rich
  diff of Markdown files there.
- The **Rich diff** button of AsciiDoc files is before **Show Entire File**,
  and the one of Markdown files is after **Show Blame**. The only header
  endpoint that Gerrit gives to plugins is before **Show Entire File**.
- AsciiDoc: includes do not resolve. The rich diff ignores conditional
  directives (`ifdef`, `ifndef`, `ifeval`) and shows each branch. Missing
  attributes show as `{name}`. The plugin removes scripts, forms, styles
  and media from passthrough HTML.
- Images load only from `data:` URIs. For other images, the rich diff shows
  the alt text, as a link for an `http(s)` URL.
- A block moved to another place can show as unchanged at one place and as
  added and removed at the other, where the source diff shows the opposite.

## Development

```sh
npm run typecheck
npm test          # unit tests
e2e/run.sh        # browser test on a temporary Gerrit site
```

`e2e/run.sh` needs Java 21 or later and Chromium. It downloads the Gerrit
war file to `e2e/.work/`. Set `GERRIT_VERSION`, `JAVA` or `CHROME` to
change the defaults. It writes screenshots to `e2e/.work/screenshots/`.

## Gerrit upgrades

The plugin extends `gr-diff-markdown-viewer`, an element of Gerrit that is
not a plugin API, and adds its diagrams to the rows of this element. Before
you upgrade Gerrit, run the browser test with the new version:

```sh
GERRIT_VERSION=3.16.0 e2e/run.sh
```

See [SPEC.md](SPEC.md) for the design.

## License

MIT. See [LICENSE](LICENSE).
