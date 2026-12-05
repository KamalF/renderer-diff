// Splits a rendered AsciiDoc file into the blocks that the rich diff aligns:
// the document title, each section title, and each block of a section. A
// block in a block (a paragraph in a NOTE) stays in its outer block, as a
// Markdown list stays one block in the rich diff of Gerrit.

export interface Block {
  /** Two blocks pair as two versions of one block only if they have the same kind. */
  kind: string;
  /** The first line in the file, 1-based. */
  start: number;
  /** The line after the last line. */
  end: number;
  node: Element;
  /** The source lines, without the blank lines at the end. */
  text: string;
}

function lineAttr(
  element: Element,
  name: 'data-line-start' | 'data-line-end' | 'data-title-end'
) {
  const value = element.getAttribute(name);
  return value === null ? undefined : Number(value);
}

const HEADING = /^H[1-6]$/;

function kindOf(element: Element): string {
  if (HEADING.test(element.tagName)) return 'heading';
  if (element.tagName === 'TABLE') return 'table';
  return element.classList[0] ?? element.tagName.toLowerCase();
}

// Elements without lines that are not content of the file: Asciidoctor
// builds them from the whole document.
function isGenerated(element: Element): boolean {
  return element.id === 'toc' || element.id === 'footnotes';
}

/**
 * The blocks of `root`, the HTML of renderAsciidoc, in file order. `lines`
 * are the lines of the file.
 */
export function splitBlocks(root: ParentNode, lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  const end = lines.length + 1;
  const textOf = (start: number, stop: number) => {
    const range = lines.slice(start - 1, stop - 1);
    while (range.length && !range[range.length - 1].trim()) range.pop();
    return range.join('\n');
  };
  const add = (kind: string, node: Element, start: number, stop: number) => {
    blocks.push({kind, start, end: stop, node, text: textOf(start, stop)});
  };

  // A passthrough block (++++) copies its HTML without a wrapper, so this
  // HTML has no lines. It takes the lines between the blocks around it.
  let orphans: Node[] = [];
  const flush = (next: number) => {
    if (!orphans.length) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'passthrough';
    wrapper.append(...orphans);
    orphans = [];
    const start = blocks.length ? blocks[blocks.length - 1].end : 1;
    add('passthrough', wrapper, Math.min(start, next), next);
  };

  let title: Element | undefined;
  const walk = (container: ParentNode) => {
    for (const node of Array.from(container.childNodes)) {
      if (!(node instanceof Element)) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
          orphans.push(node);
        }
        continue;
      }
      const start = lineAttr(node, 'data-line-start');
      if (start === undefined) {
        if (node.id === 'preamble' || node.classList.contains('sectionbody')) {
          walk(node);
        } else if (node.tagName === 'H1' && container === root && !blocks.length) {
          title = node;
        } else if (!isGenerated(node) && !HEADING.test(node.tagName)) {
          // A section title has no lines: its section has them.
          orphans.push(node);
        }
        continue;
      }
      flush(start);
      const stop = lineAttr(node, 'data-line-end') ?? end;
      if (/^sect[1-6]$/.test(node.classList[0] ?? '')) {
        const heading = Array.from(node.children).find(c => HEADING.test(c.tagName));
        add('heading', heading ?? node, start, lineAttr(node, 'data-title-end') ?? stop);
        walk(node);
        continue;
      }
      add(kindOf(node), node, start, stop);
    }
  };
  walk(root);
  flush(end);

  // The document title and the header lines under it (attributes, author)
  // end where the first block starts.
  if (title) {
    const first = blocks.length ? blocks[0].start : end;
    const line = lines.findIndex(l => /^=\s+\S/.test(l)) + 1;
    const start = line > 0 && line < first ? line : 1;
    blocks.unshift({
      kind: 'heading',
      start,
      end: first,
      node: title,
      text: textOf(start, first),
    });
  }
  return blocks;
}
