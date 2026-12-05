import DOMPurify from 'dompurify';
import {load, LoggerManager, NullLogger, type AbstractBlock} from '@asciidoctor/core';
import {isLoadableImage, isWebUrl} from './util';

// Asciidoctor logs the problems of the file (a section level out of
// sequence, a missing include) to the console, as errors. They are the
// concern of the author, not of the reviewer's browser.
LoggerManager.setLogger(NullLogger.create());

function isDescendant(node: AbstractBlock, ancestor: AbstractBlock): boolean {
  for (let p = node.getParent(); p; p = p.getParent()) {
    if (p === ancestor) return true;
  }
  return false;
}

// The Table type of Asciidoctor is not exported.
type TableBlock = AbstractBlock & {
  rows: {bySection(): [string, AbstractBlock[][]][]};
};

// If the condition of a conditional block (ifdef, ifndef, ifeval) is false,
// Asciidoctor drops its lines. The attributes often come from the page that
// includes the file, and the plugin cannot know them. So that the pane shows
// each line of the file, remove the directive lines before the conversion,
// and keep the lines of each branch. A one-line ifdef or ifndef keeps its
// text, as when its condition is true.
//
// It returns the kept lines, and the line in the file of each kept line, with
// one more item: the line after the last one.
function removeConditionals(source: string): {lines: string[]; fileLines: number[]} {
  const lines: string[] = [];
  const fileLines: number[] = [];
  const all = source.replace(/\n$/, '').split('\n');
  all.forEach((line, i) => {
    // The pattern of Asciidoctor (ConditionalDirectiveRx), without the
    // escaped form (\ifdef), which Asciidoctor shows as text.
    const match = /^(ifdef|ifndef|ifeval|endif)::\S*?\[(.+)?\]$/.exec(line.trimEnd());
    if (match && !(match[2] && (match[1] === 'ifdef' || match[1] === 'ifndef'))) return;
    lines.push(match ? match[2] : line);
    fileLines.push(i + 1);
  });
  fileLines.push(all.length + 1);
  return {lines, fileLines};
}

// Asciidoctor gives the start line of each block, but not the end line. A
// block ends where the next block that it does not contain starts. The
// converter keeps a role in the class attribute of the block element. The
// role has a random token, so that passthrough HTML in the file cannot fake
// it, and the plugin changes it to line attributes after sanitizing.
//
// The converter gives no class to a table row. The returned map gives the
// row bounds of each table, by the start line of the table (see
// setRowLines).
async function convertWithLines(
  source: string,
  token: string
): Promise<{html: string; rows: Map<number, number[]>}> {
  const {lines, fileLines} = removeConditionals(source);
  const fileLine = (line: number) => fileLines[line - 1];
  const doc = await load(lines.join('\n') + '\n', {
    safe: 'secure',
    sourcemap: true,
    attributes: {showtitle: true},
  });
  const blocks = doc
    .findBy()
    .filter(b => b.getContext() !== 'document' && b.getLineNumber());
  // Asciidoctor gives the line of the delimiter or of the first content
  // line. A block title (.Title), an attribute list ([source,c], [NOTE]) or
  // an anchor ([[id]]) just above the block belongs to the block. Like
  // Asciidoctor, ignore trailing spaces and the \r of CRLF line ends.
  const starts = blocks.map(b => {
    let start = b.getLineNumber()!;
    while (start > 1 && /^(\[.*\]|\.[^.\s].*)$/.test(lines[start - 2].trimEnd())) {
      start--;
    }
    return start;
  });
  const rows = new Map<number, number[]>();
  blocks.forEach((block, i) => {
    const start = starts[i];
    const next = blocks.findIndex(
      (b, j) => j > i && !isDescendant(b, block) && starts[j] > start
    );
    const end = next === -1 ? lines.length + 1 : starts[next];
    block.addRole(`${token}-${fileLine(start)}-${fileLine(end)}`);
    // The title of a section ends where its first block starts. This block
    // can be a passthrough block, which has no element of its own.
    if (block.getContext() === 'section') {
      const first = blocks[i + 1];
      const titleEnd = first && isDescendant(first, block) ? starts[i + 1] : end;
      block.addRole(`${token}-title-${fileLine(titleEnd)}`);
    }
    // The HTML converter drops the [mermaid] style. Keep it as a class, so
    // that the pane finds the diagram.
    if (block.getStyle() === 'mermaid') block.addRole('mermaid');
    // A row starts at the line of its first cell. In a CSV or DSV table,
    // Asciidoctor gives that cell the line of the previous row, so these
    // tables keep one range.
    if (block.getContext() === 'table' && block.getAttribute('format', 'psv') === 'psv') {
      const rowStarts = (block as TableBlock).rows
        .bySection()
        .flatMap(([, section]) => section.map(row => row[0].getLineNumber()!));
      rows.set(fileLine(start), [...rowStarts, end].map(fileLine));
    }
  });
  return {html: await doc.convert(), rows};
}

function setLines(root: DocumentFragment, token: string) {
  const lines = new RegExp(`^${token}-(\\d+)-(\\d+)$`);
  const title = new RegExp(`^${token}-title-(\\d+)$`);
  for (const element of root.querySelectorAll('[class]')) {
    for (const name of [...element.classList]) {
      const match = lines.exec(name);
      const titleMatch = title.exec(name);
      if (!match && !titleMatch) continue;
      element.classList.remove(name);
      if (match) {
        element.setAttribute('data-line-start', match[1]);
        element.setAttribute('data-line-end', match[2]);
      } else {
        element.setAttribute('data-title-end', titleMatch![1]);
      }
    }
    if (!element.classList.length) element.removeAttribute('class');
  }
}

// A row ends where the next row starts. The last row ends with the table.
function setRowLines(root: DocumentFragment, rows: Map<number, number[]>) {
  for (const table of root.querySelectorAll<HTMLElement>('table[data-line-start]')) {
    const bounds = rows.get(Number(table.dataset['lineStart']));
    if (!bounds) continue;
    table.querySelectorAll(':scope > * > tr').forEach((tr, i) => {
      tr.setAttribute('data-line-start', String(bounds[i]));
      tr.setAttribute('data-line-end', String(bounds[i + 1]));
    });
  }
}

// Passthrough blocks (++++) and pass:[] copy raw HTML to the output. A file
// must not run code in the Gerrit page, show a form that sends what the
// reviewer types to another host, restyle the page, or make the browser send
// requests. Remove scripts and event handlers (DOMPurify default), SVG and
// MathML, form elements, styles, and the elements and attributes that load
// a URL, except img (see isLoadableImage).
const PURIFY_CONFIG = {
  USE_PROFILES: {html: true},
  FORBID_TAGS: [
    'style', 'form', 'input', 'button', 'select', 'textarea', 'option',
    'video', 'audio', 'source', 'track', 'picture',
  ],
  // The line attributes come from the plugin only (see setLines). The rich
  // diff of Gerrit reads data-side and data-line to find the line of a new
  // comment.
  FORBID_ATTR: [
    'style', 'srcset', 'poster', 'background',
    'data-line-start', 'data-line-end', 'data-title-end',
    'data-side', 'data-line',
  ],
};

// Classes that the rich diff of Gerrit and this plugin give to their own
// elements. A file must not fake a diff cell, a highlight or a diagram.
const RESERVED_CLASS = /^(diff-|unified-|cell-|add-comment|selection-|rd-)/;

function removeReservedClasses(root: DocumentFragment) {
  for (const element of root.querySelectorAll('[class]')) {
    for (const name of [...element.classList]) {
      if (RESERVED_CLASS.test(name)) element.classList.remove(name);
    }
    if (!element.classList.length) element.removeAttribute('class');
  }
}

export async function renderAsciidoc(source: string): Promise<string> {
  const token = `rd-${crypto.randomUUID()}`;
  const {html, rows} = await convertWithLines(source, token);
  const fragment = DOMPurify.sanitize(html, {
    ...PURIFY_CONFIG,
    RETURN_DOM_FRAGMENT: true,
  });
  setLines(fragment, token);
  removeReservedClasses(fragment);
  setRowLines(fragment, rows);
  for (const img of fragment.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (isLoadableImage(src)) continue;
    const web = isWebUrl(src);
    const alt = document.createElement(web ? 'a' : 'span');
    if (web) alt.setAttribute('href', src);
    alt.className = 'image-alt';
    alt.textContent = `[${img.getAttribute('alt') ?? ''}]`;
    img.replaceWith(alt);
  }
  const container = document.createElement('div');
  container.append(fragment);
  return container.innerHTML;
}
