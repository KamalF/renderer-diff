// The rich diff of an AsciiDoc file. It extends gr-diff-markdown-viewer, the
// rich diff of Markdown files in Gerrit 3.15, and changes only how the rows
// are computed. So the view, the comments, the side-by-side and unified
// modes, and the styles are those of Gerrit.
//
// gr-diff-markdown-viewer is not a plugin API. Gerrit can change it in any
// release: run the browser test (e2e/run.sh) before each Gerrit upgrade.

import type {DiffInfo} from '@gerritcodereview/typescript-api/diff';
import {css} from 'lit';
import type {Row} from './rows';

export const VIEWER_TAG = 'renderer-diff-asciidoc-viewer';

/** The parts of gr-diff-markdown-viewer that the plugin uses. */
export interface MarkdownViewer extends HTMLElement {
  diff?: DiffInfo;
  path?: string;
  patchRange?: unknown;
  alignedRows: Row[];
  readonly renderRoot: ShadowRoot;
  readonly updateComplete: Promise<boolean>;
  autoSaveDrafts(): Promise<void>;
  createCommentFromSelectionOrHover(): void;
  requestUpdate(): void;
}

/** The methods that the AsciiDoc viewer overrides or calls. */
interface ViewerBase extends MarkdownViewer {
  recomputeAlignedRows(): void;
  render(): unknown;
  connectedCallback(): void;
  disconnectedCallback(): void;
}

interface ViewerClass {
  new (): ViewerBase;
  readonly styles: unknown[];
  readonly prototype: ViewerBase;
}

// Asciidoctor classes, after the default style sheet of Asciidoctor. The
// viewer of Gerrit styles headings, paragraphs, lists, tables and code.
const ASCIIDOC_STYLES = css`
  /* Release notes and guides go down to level 5 sections. The default size
     of h5 and h6 is smaller than the text. */
  h4 {
    font-size: 1.05em;
  }
  h5,
  h6 {
    font-size: 1em;
  }
  .title {
    font-style: italic;
    color: var(--deemphasized-text-color, #5f6368);
    margin: var(--spacing-xs, 4px) 0;
  }
  .admonitionblock > table {
    border: 0;
    margin: 0;
  }
  .admonitionblock td {
    border: 0;
    vertical-align: top;
    padding: var(--spacing-xs, 4px) var(--spacing-m, 12px);
  }
  .admonitionblock td.icon {
    width: 1%;
    white-space: nowrap;
    font-weight: var(--font-weight-bold, 600);
    text-transform: uppercase;
  }
  .admonitionblock td.icon .title {
    font-style: normal;
    color: inherit;
    margin: 0;
  }
  .admonitionblock td.content {
    border-left: 2px solid var(--border-color, #e0e0e0);
  }
  .admonitionblock.warning td.icon,
  .admonitionblock.caution td.icon {
    color: var(--negative-red-text-color, #cf222e);
  }
  .admonitionblock.important td.icon {
    color: var(--warning-foreground, #e37400);
  }
  .admonitionblock.note td.icon,
  .admonitionblock.tip td.icon {
    color: var(--link-color, #1a73e8);
  }
  .exampleblock > .content,
  .sidebarblock > .content {
    border: 1px solid var(--border-color, #e0e0e0);
    border-radius: 4px;
    padding: var(--spacing-s, 8px) var(--spacing-m, 12px);
  }
  .sidebarblock > .content {
    background-color: var(--background-color-secondary, #f8f9fa);
  }
  .sidebarblock > .content > .title {
    font-style: normal;
    font-weight: var(--font-weight-bold, 600);
  }
  .quoteblock,
  .verseblock {
    border-left: 4px solid var(--border-color, #d0d7de);
    padding: 0 var(--spacing-m, 12px);
    color: var(--deemphasized-text-color, #5f6368);
  }
  .quoteblock blockquote {
    border: 0;
    padding: 0;
    margin: 0;
  }
  .verseblock pre {
    font-family: inherit;
    background: none;
    border: 0;
    padding: 0;
    white-space: pre-wrap;
  }
  .attribution {
    font-size: var(--font-size-small, 12px);
    text-align: right;
  }
  .literalblock,
  .listingblock,
  .imageblock,
  .openblock,
  .exampleblock,
  .sidebarblock,
  .admonitionblock,
  .dlist,
  .colist {
    margin-bottom: var(--spacing-xs, 4px);
  }
  dt {
    font-weight: var(--font-weight-bold, 600);
  }
  dd {
    margin-left: var(--spacing-xl, 24px);
  }
  .hdlist td {
    border: 0;
    vertical-align: top;
  }
  .ulist.checklist ul,
  .ulist.none ul,
  .ulist.unstyled ul {
    list-style: none;
    padding-left: var(--spacing-m, 12px);
  }
  table.tableblock.fit-content,
  table.tableblock[style*='width'] {
    width: auto;
  }
  p.tableblock {
    margin: 0;
  }
  .halign-center {
    text-align: center;
  }
  .halign-right {
    text-align: right;
  }
  .valign-middle {
    vertical-align: middle;
  }
  .valign-bottom {
    vertical-align: bottom;
  }
  .conum {
    font-weight: var(--font-weight-bold, 600);
    color: var(--link-color, #1a73e8);
  }
  kbd {
    font-family: var(--monospace-font-family, monospace);
    font-size: var(--font-size-code, 12px);
    border: 1px solid var(--border-color, #e0e0e0);
    border-radius: 3px;
    padding: 0 4px;
  }
  .menuseq,
  .menuref {
    font-weight: var(--font-weight-bold, 600);
  }
  .underline {
    text-decoration: underline;
  }
  .line-through {
    text-decoration: line-through;
  }
  .big {
    font-size: larger;
  }
  .small {
    font-size: smaller;
  }
  .text-center {
    text-align: center;
  }
  .text-right {
    text-align: right;
  }
  .image-alt {
    color: var(--deemphasized-text-color, #5f6368);
  }
  .rd-message {
    padding: var(--spacing-l, 16px);
    color: var(--deemphasized-text-color, #5f6368);
    font-style: italic;
  }
`;

function message(text: string): HTMLElement {
  const element = document.createElement('div');
  element.className = 'rd-message';
  element.textContent = text;
  return element;
}

// The same test as the viewer of Gerrit: the key goes to a text field.
function isTyping(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0] as HTMLElement | undefined;
  return (
    target?.tagName === 'INPUT' ||
    target?.tagName === 'TEXTAREA' ||
    target?.tagName === 'GR-TEXTAREA' ||
    !!target?.isContentEditable
  );
}

/**
 * Defines the viewer element, once gr-diff-markdown-viewer exists. Returns
 * false on a Gerrit without it.
 */
export function defineViewer(): boolean {
  if (customElements.get(VIEWER_TAG)) return true;
  const Base = customElements.get('gr-diff-markdown-viewer') as unknown as
    | ViewerClass
    | undefined;
  if (!Base || !('recomputeAlignedRows' in Base.prototype)) return false;

  const baseStyles = Base.styles;
  class AsciidocViewer extends Base {
    static override get styles() {
      return [...baseStyles, ASCIIDOC_STYLES];
    }

    // Each computation of the rows gets a new object. Only the last one sets
    // its rows: the diff can change while Asciidoctor runs.
    private computation?: object;
    private status?: HTMLElement;

    // Gerrit calls this method when the diff changes. Its own version
    // parses Markdown.
    override recomputeAlignedRows() {
      const computation = {};
      this.computation = computation;
      this.alignedRows = [];
      const diff = this.diff;
      if (!diff) {
        this.status = undefined;
        return;
      }
      this.status = message('Loading…');
      import('./rows')
        .then(({asciidocRows}) => asciidocRows(diff))
        .then(
          rows => {
            if (this.computation !== computation) return;
            this.status = undefined;
            this.alignedRows = rows;
          },
          (error: unknown) => {
            if (this.computation !== computation) return;
            this.status = message(`Cannot render the file: ${error}`);
            this.requestUpdate();
          }
        );
    }

    override render() {
      return this.status ?? super.render();
    }

    override connectedCallback() {
      super.connectedCallback();
      window.addEventListener('keydown', this.onKeyDown, true);
      this.renderRoot.addEventListener('click', this.onClick);
    }

    override disconnectedCallback() {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.renderRoot.removeEventListener('click', this.onClick);
      super.disconnectedCallback();
    }

    // The diff view of Gerrit creates a comment with the key "c": in the rich
    // diff of Markdown, in the viewer; for other files, at the cursor of the
    // diff, which this viewer hides. So the viewer takes the key first.
    private readonly onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'c' && event.key !== 'C') return;
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event)) return;
      if (!this.isConnected || !this.getClientRects().length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.createCommentFromSelectionOrHover();
    };

    // A link to "#id" in the file goes to that element on the same side.
    // Without this, the browser would change the URL of the Gerrit page.
    private readonly onClick = (event: Event) => {
      const link = event
        .composedPath()
        .find((e): e is HTMLAnchorElement => e instanceof HTMLAnchorElement);
      const href = link?.getAttribute('href');
      if (!link || !href?.startsWith('#')) return;
      event.preventDefault();
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        // A malformed escape: look for the id as written.
      }
      const sideOf = (e: Element) => e.closest('[data-side]')?.getAttribute('data-side');
      const targets = [...this.renderRoot.querySelectorAll(`[id="${CSS.escape(id)}"]`)];
      const target = targets.find(t => sideOf(t) === sideOf(link)) ?? targets[0];
      target?.scrollIntoView({block: 'center'});
    };
  }
  customElements.define(VIEWER_TAG, AsciidocViewer);
  return true;
}
