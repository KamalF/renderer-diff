// Renders the Mermaid diagrams of the rich diff, for Markdown files (the
// viewer of Gerrit) and for AsciiDoc files (the viewer of this plugin).
//
// Mermaid is about 5 MB, ten times the plugin. Gerrit loads plugins on each
// page, so Mermaid is a separate file in the static/ directory of the Gerrit
// site, which the plugin fetches only when a file has a diagram.
//
// Mermaid lets HTML in labels through (remote images, forms), and it
// renders into the document to measure the diagram. So each diagram renders
// in its own sandboxed iframe: an opaque origin without access to the Gerrit
// page or its cookies, no form submission, no navigation of the page, and a
// Content-Security-Policy that blocks all requests.
//
// The viewer renders its rows with Lit. The plugin adds its elements next to
// the code block and hides the code block, but never moves or removes an
// element of Lit. When Lit renders other content in a row, the plugin finds
// the change on the next update and renders the diagram again.

import {css} from 'lit';

declare global {
  interface Window {
    CANONICAL_PATH?: string;
  }
}

const CONFIG = {
  startOnLoad: false,
  // Without this, Mermaid adds an error image to the page body.
  suppressErrorRendering: true,
  // Strict: no click handlers, and Mermaid sanitizes the labels.
  securityLevel: 'strict',
  // A diagram can change its configuration with an init directive. These
  // keys stay as set here.
  secure: [
    'secure',
    'securityLevel',
    'startOnLoad',
    'suppressErrorRendering',
    'maxTextSize',
    'maxEdges',
    'themeCSS',
    'themeVariables',
    'fontFamily',
    'altFontFamily',
  ],
};

const STYLES = css`
  .rd-diagram iframe {
    display: block;
    width: 100%;
    border: 0;
    /* A diagram has nothing to click, and a click is the way to make the
       frame load another page. */
    pointer-events: none;
  }
  .rd-source {
    font: inherit;
    font-size: var(--font-size-small, 12px);
    color: var(--link-color, #1a73e8);
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
  }
  .rd-error {
    color: var(--error-text-color, #c5221f);
    font-style: italic;
  }
`;

interface FrameMessage {
  rendererDiff: true;
  key: string;
  height?: number;
  error?: string;
}

interface Diagram {
  pre: HTMLElement;
  /** The source of the diagram when the plugin rendered it. */
  source: string;
  /** The element of the plugin, before the code block. */
  holder: HTMLElement;
  frameWindow?: Window;
}

// One listener for all frames. The key is the window of a frame, so that an
// entry goes away with its frame.
const handlers = new WeakMap<object, (message: FrameMessage) => void>();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (event: MessageEvent<FrameMessage>) => {
    if (!event.source || !event.data?.rendererDiff) return;
    handlers.get(event.source)?.(event.data);
  });
}

// A sandboxed frame has an opaque origin, and the browser does not use its
// HTTP cache for it: each frame would download the 5 MB again. So the plugin
// fetches mermaid.min.js once (same origin, cached) and puts it inline in
// each frame, which then makes no request at all.
let mermaidScript: Promise<string> | undefined;

function loadMermaid(): Promise<string> {
  if (!mermaidScript) {
    const url = `${window.CANONICAL_PATH ?? ''}/static/mermaid.min.js`;
    mermaidScript = fetch(url).then(async response => {
      if (!response.ok) {
        throw new Error(`cannot load ${url}: HTTP ${response.status}`);
      }
      const script = await response.text();
      // "<script" or "</script" in the text would end the inline element.
      if (/<\/?script/i.test(script)) {
        throw new Error(`cannot put ${url} inline`);
      }
      return script;
    });
    // Try again for the next diagram.
    mermaidScript.catch(() => (mermaidScript = undefined));
  }
  return mermaidScript;
}

// JSON in a <script> element: escape "<" so that "</script>" in a diagram
// cannot end the element.
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function frameDocument(source: string, script: string, key: string): string {
  const nonce = crypto.randomUUID();
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    'img-src data:',
    'font-src data:',
  ].join('; ');
  const dark = document.documentElement.classList.contains('darkTheme');
  const config = {...CONFIG, theme: dark ? 'dark' : 'default'};
  return `<!doctype html>
<html><head>
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>html, body { margin: 0; overflow: hidden; }</style>
<script nonce="${nonce}">${script}</script>
</head><body>
<script nonce="${nonce}">
const post = message => parent.postMessage({rendererDiff: true, key: ${scriptJson(key)}, ...message}, '*');
if (!window.mermaid) {
  post({error: 'cannot run mermaid.min.js'});
} else {
  mermaid.initialize(${scriptJson(config)});
  mermaid.render('diagram', ${scriptJson(source)}).then(({svg}) => {
    document.body.innerHTML = svg;
    // A link (<a>, <area>) would load another page in the frame, inside the
    // Gerrit page. Remove each link target. Keep the elements: an <a> can
    // carry the position of a node.
    for (const element of document.querySelectorAll('*')) {
      element.removeAttribute('href');
      element.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
    }
    const report = () => post({height: document.documentElement.scrollHeight});
    new ResizeObserver(report).observe(document.body);
  }, error => post({error: String((error && error.message) || error)}));
}
</script>
</body></html>`;
}

const diagrams = new WeakMap<Node, Set<Diagram>>();
const byPre = new WeakMap<Element, Diagram>();

// Each diagram loads its frame when its code block comes near the window:
// each frame runs its own copy of Mermaid, about 0.3 s and 8 MB.
let observer: IntersectionObserver | undefined;

function observe(diagram: Diagram) {
  if (typeof IntersectionObserver === 'undefined') {
    start(diagram);
    return;
  }
  observer ??= new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer!.unobserve(entry.target);
        const diagram = byPre.get(entry.target);
        if (diagram) start(diagram);
      }
    },
    {rootMargin: '1000px 0px'}
  );
  observer.observe(diagram.pre);
}

function showError(diagram: Diagram, error: unknown) {
  const message = document.createElement('div');
  message.className = 'rd-error';
  message.textContent = `Cannot render the diagram: ${error}`;
  diagram.holder.replaceChildren(message);
  diagram.pre.hidden = false;
}

async function start(diagram: Diagram) {
  let script: string;
  try {
    script = await loadMermaid();
  } catch (e) {
    showError(diagram, e);
    return;
  }
  // The row can show other content while the script loads.
  if (!diagram.holder.isConnected) return;
  listen();
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.tabIndex = -1;
  // A page that the frame loads instead of its own document does not know
  // the key, so it cannot resize the frame or send an error.
  const key = crypto.randomUUID();
  frame.srcdoc = frameDocument(diagram.source, script, key);
  // Not hidden: Mermaid measures text, which fails in a frame that the
  // browser does not render (display: none) in some browsers.
  frame.style.height = '0';
  diagram.holder.replaceChildren(frame);
  const frameWindow = frame.contentWindow!;
  diagram.frameWindow = frameWindow;
  const fail = (error: string) => {
    handlers.delete(frameWindow);
    showError(diagram, error);
  };
  handlers.set(frameWindow, message => {
    if (message.key !== key) return;
    if (message.error !== undefined) {
      fail(message.error);
    } else if (message.height !== undefined) {
      frame.style.height = `${message.height}px`;
      if (!diagram.holder.querySelector('.rd-source')) showDiagram(diagram);
    }
  });
  // The frame loads its own document once. Another load means that the
  // diagram made the frame load a page, by a way that the link strip in the
  // frame missed. Remove the frame with that page.
  let loads = 0;
  frame.addEventListener('load', () => {
    if (++loads > 1) fail('the diagram tried to load another page');
  });
}

// The diagram replaces the code block. A button shows the code block again,
// with the highlights of the changed lines.
function showDiagram(diagram: Diagram) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rd-source';
  const label = () => (button.textContent = diagram.pre.hidden ? 'Show source' : 'Hide source');
  button.addEventListener('click', () => {
    diagram.pre.hidden = !diagram.pre.hidden;
    label();
  });
  diagram.pre.hidden = true;
  label();
  diagram.holder.append(button);
}

function remove(diagram: Diagram) {
  observer?.unobserve(diagram.pre);
  byPre.delete(diagram.pre);
  if (diagram.frameWindow) handlers.delete(diagram.frameWindow);
  diagram.holder.remove();
  diagram.pre.hidden = false;
}

/** The code blocks of diagrams: Markdown and AsciiDoc [source,mermaid], and AsciiDoc [mermaid]. */
function diagramBlocks(root: ParentNode): Set<HTMLElement> {
  const blocks = new Set<HTMLElement>();
  for (const code of root.querySelectorAll('code.language-mermaid')) {
    const pre = code.closest('pre');
    if (pre) blocks.add(pre);
  }
  for (const pre of root.querySelectorAll<HTMLElement>('.mermaid pre')) blocks.add(pre);
  return blocks;
}

function addStyles(root: ParentNode) {
  if (!(root instanceof ShadowRoot)) return;
  const sheet = STYLES.styleSheet;
  if (sheet && !root.adoptedStyleSheets.includes(sheet)) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }
}

/**
 * Renders the diagrams of `root`. Call it after each update of the content:
 * it keeps the diagrams whose source did not change.
 */
export function renderDiagrams(root: ParentNode) {
  const current = diagramBlocks(root);
  let tracked = diagrams.get(root);
  for (const diagram of tracked ?? []) {
    if (current.has(diagram.pre) && diagram.pre.textContent === diagram.source) continue;
    remove(diagram);
    tracked!.delete(diagram);
  }
  if (!current.size) return;
  addStyles(root);
  if (!tracked) diagrams.set(root, (tracked = new Set()));
  for (const pre of current) {
    if (byPre.has(pre)) continue;
    const holder = document.createElement('div');
    holder.className = 'rd-diagram';
    pre.before(holder);
    const diagram: Diagram = {pre, source: pre.textContent ?? '', holder};
    byPre.set(pre, diagram);
    tracked.add(diagram);
    observe(diagram);
  }
}

/**
 * Renders the diagrams of each rich diff: after each update of
 * gr-diff-markdown-viewer, also of the AsciiDoc viewer, which extends it.
 */
export async function installDiagrams() {
  await customElements.whenDefined('gr-diff-markdown-viewer');
  const viewer = customElements.get('gr-diff-markdown-viewer')!;
  const prototype = viewer.prototype as HTMLElement & {
    updated?(changed: unknown): void;
    renderRoot: ParentNode;
  };
  const updated = prototype.updated;
  prototype.updated = function (this: typeof prototype, changed: unknown) {
    updated?.call(this, changed);
    renderDiagrams(this.renderRoot);
  };
}
