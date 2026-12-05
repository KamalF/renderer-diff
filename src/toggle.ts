import {LitElement, html, nothing} from 'lit';
import type {PluginApi} from '@gerritcodereview/typescript-api/plugin';
import {diffViewOf, toggleRich} from './content';
import {isAsciidocPath} from './util';
import {defineViewer} from './viewer';

/**
 * The "Rich diff" button of an AsciiDoc file, in the diff header. It uses
 * the sidebarTrigger endpoint, the only endpoint in the header, but opens no
 * sidebar.
 */
export class RendererDiffToggle extends LitElement {
  static override properties = {
    plugin: {attribute: false},
    onTrigger: {attribute: false},
    openSidebar: {attribute: false},
  };

  declare plugin?: PluginApi;
  declare onTrigger?: (name: string) => void;
  declare openSidebar?: {name?: string};

  private closing = false;

  // Gerrit sets a new onTrigger function each time that the diff view
  // renders, also when the reviewer goes to another file or switches the
  // rich diff. So this element renders again with the new state.
  protected override updated() {
    // The plugin had a sidebar before Gerrit 3.15. Gerrit keeps it open from
    // the user preference, and would show an empty sidebar: close it.
    const name = this.plugin?.getPluginName();
    const open = !!name && this.openSidebar?.name === name;
    if (open && !this.closing) setTimeout(() => this.onTrigger?.(name));
    this.closing = open;
  }

  override render() {
    const view = diffViewOf(this);
    if (!view || !isAsciidocPath(view.path) || !defineViewer()) return nothing;
    const rich = !!view.showRichMarkdown;
    return html`
      <gr-tooltip-content
        has-tooltip
        position-below
        title=${rich ? 'Switch to source diff' : 'Switch to rich rendered AsciiDoc diff'}
      >
        <gr-button link @click=${() => toggleRich(view)}>
          <gr-icon icon=${rich ? 'code' : 'preview'} filled></gr-icon>
          ${rich ? 'Source diff' : 'Rich diff'}
        </gr-button>
      </gr-tooltip-content>
    `;
  }
}

customElements.define('renderer-diff-toggle', RendererDiffToggle);
