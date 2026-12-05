// Shows the rich diff of an AsciiDoc file in place of the diff. The element
// decorates the diff-content endpoint of the diff view, so it sits next to
// gr-diff-host and gets it as `content`.
//
// The diff view of Gerrit 3.15 keeps the rich diff mode of Markdown files in
// its showRichMarkdown property, while the reviewer goes from file to file.
// The AsciiDoc rich diff uses the same property, so both kinds of files
// show in the same mode.

import type {DiffInfo} from '@gerritcodereview/typescript-api/diff';
import {isAsciidocPath} from './util';
import {defineViewer, type MarkdownViewer, VIEWER_TAG} from './viewer';

interface DiffHost extends HTMLElement {
  path?: string;
  patchRange?: unknown;
  diff?: DiffInfo;
  autoSaveDrafts?(): Promise<void>;
}

export interface DiffView extends HTMLElement {
  path?: string;
  showRichMarkdown?: boolean;
}

export function diffViewOf(element: Element): DiffView | undefined {
  const root = element.getRootNode();
  if (!(root instanceof ShadowRoot) || root.host.tagName !== 'GR-DIFF-VIEW') {
    return undefined;
  }
  return root.host as DiffView;
}

const changes = new EventTarget();
const shown = new Set<RendererDiffContent>();

/** Switches the diff view between the rich diff and the source diff. */
export async function toggleRich(view: DiffView) {
  const rich = !!view.showRichMarkdown;
  // Save the comment that the reviewer is writing, as Gerrit does when it
  // switches the view of a Markdown file.
  if (rich) {
    await Promise.all([...shown].map(content => content.viewer?.autoSaveDrafts()));
  } else {
    await view.shadowRoot?.querySelector<DiffHost>('gr-diff-host')?.autoSaveDrafts?.();
  }
  view.showRichMarkdown = !rich;
  changes.dispatchEvent(new Event('change'));
}

export class RendererDiffContent extends HTMLElement {
  plugin?: unknown;
  /** The gr-diff-host element, from the endpoint. */
  content?: HTMLElement;
  viewer?: MarkdownViewer;
  private host?: DiffHost;
  private view?: DiffView;

  connectedCallback() {
    this.view = diffViewOf(this);
    this.host = (this.content ??
      this.parentElement?.querySelector('gr-diff-host') ??
      undefined) as DiffHost | undefined;
    this.host?.addEventListener('diff-changed', this.update);
    changes.addEventListener('change', this.update);
    this.update();
  }

  disconnectedCallback() {
    this.host?.removeEventListener('diff-changed', this.update);
    changes.removeEventListener('change', this.update);
    this.show(undefined);
  }

  private readonly update = () => {
    const host = this.host;
    const rich =
      !!host &&
      !!this.view?.showRichMarkdown &&
      isAsciidocPath(host.path) &&
      defineViewer();
    this.show(rich ? host : undefined);
  };

  private show(host: DiffHost | undefined) {
    if (this.host) this.host.style.display = host ? 'none' : '';
    if (!host) {
      shown.delete(this);
      this.viewer?.remove();
      this.viewer = undefined;
      return;
    }
    shown.add(this);
    if (!this.viewer) {
      this.viewer = document.createElement(VIEWER_TAG) as MarkdownViewer;
      this.append(this.viewer);
    }
    // The viewer finds the comments of the file from the path and the patch
    // range, and computes its rows when the diff changes.
    this.viewer.path = host.path;
    this.viewer.patchRange = host.patchRange;
    this.viewer.diff = host.diff;
  }
}

customElements.define('renderer-diff-content', RendererDiffContent);
