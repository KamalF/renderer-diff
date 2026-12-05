// Highlights the changes inside a modified block, on the rendered HTML. The
// classes are those of the Markdown rich diff of Gerrit, so that its styles
// apply: <del class="diff-highlight-del"> and <ins class="diff-highlight-add">
// for words, and diff-code-line-del or diff-code-line-add for a changed line
// of code.

import {
  diffSequences,
  distance,
  isSpace,
  MAX_DISTANCE,
  pairItems,
  pairScore,
  tokenizeCode,
  tokenizeWords,
} from './diff';

type Side = 'del' | 'ins';

const HIGHLIGHT: Record<Side, string> = {
  del: 'diff-highlight-del',
  ins: 'diff-highlight-add',
};

interface Token {
  node: Text;
  start: number;
  end: number;
  text: string;
}

function textTokens(root: Element): Token[] {
  const tokens: Token[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    let start = 0;
    for (const word of tokenizeWords(text.data)) {
      tokens.push({node: text, start, end: start + word.length, text: word});
      start += word.length;
    }
  }
  return tokens;
}

// Any white space matches any white space: a paragraph that wraps at other
// words renders the same.
const key = (token: string) => (isSpace(token) ? ' ' : token);

/**
 * The tokens that changed on each side. If the two texts are too far apart,
 * all words changed: a word-by-word highlight of two unrelated texts is noise.
 */
function changedTokens(a: string[], b: string[]): [boolean[], boolean[]] {
  const changedA = a.map(t => !isSpace(t));
  const changedB = b.map(t => !isSpace(t));
  if (distance(a, b) > MAX_DISTANCE) return [changedA, changedB];
  const edits = diffSequences(a.map(key), b.map(key));
  if (!edits) return [changedA, changedB];
  changedA.fill(false);
  changedB.fill(false);
  for (const edit of edits) {
    if (edit.op === 'deleted') changedA[edit.a] = !isSpace(a[edit.a]);
    if (edit.op === 'added') changedB[edit.b] = !isSpace(b[edit.b]);
  }
  return [changedA, changedB];
}

// White space between two changed words of one text node changes too, so
// that the highlight of several words is one span.
function joinSpaces(tokens: Token[], changed: boolean[]) {
  for (let i = 1; i < tokens.length - 1; i++) {
    if (
      isSpace(tokens[i].text) &&
      changed[i - 1] &&
      changed[i + 1] &&
      tokens[i - 1].node === tokens[i].node &&
      tokens[i + 1].node === tokens[i].node
    ) {
      changed[i] = true;
    }
  }
}

function wrapRanges(tokens: Token[], changed: boolean[], side: Side) {
  const ranges = new Map<Text, [number, number][]>();
  tokens.forEach((token, i) => {
    if (!changed[i]) return;
    const list = ranges.get(token.node) ?? [];
    const last = list[list.length - 1];
    if (last && last[1] === token.start) {
      last[1] = token.end;
    } else {
      list.push([token.start, token.end]);
    }
    ranges.set(token.node, list);
  });
  for (const [node, list] of ranges) {
    const document = node.ownerDocument;
    const fragment = document.createDocumentFragment();
    let position = 0;
    for (const [start, end] of list) {
      if (start > position) fragment.append(node.data.slice(position, start));
      const mark = document.createElement(side);
      mark.className = HIGHLIGHT[side];
      mark.textContent = node.data.slice(start, end);
      fragment.append(mark);
      position = end;
    }
    if (position < node.data.length) fragment.append(node.data.slice(position));
    node.replaceWith(fragment);
  }
}

/** Highlights the words that differ between `a` and `b`. */
export function markWords(a: Element, b: Element) {
  const tokensA = textTokens(a);
  const tokensB = textTokens(b);
  const [changedA, changedB] = changedTokens(
    tokensA.map(t => t.text),
    tokensB.map(t => t.text)
  );
  joinSpaces(tokensA, changedA);
  joinSpaces(tokensB, changedB);
  wrapRanges(tokensA, changedA, 'del');
  wrapRanges(tokensB, changedB, 'ins');
}

// A list item or a table row whose text all changed is a new or a removed
// item. The styles of Gerrit color its marker or its cells.
const ITEM_CLASS: Record<Side, Record<'LI' | 'TR', string>> = {
  del: {LI: 'diff-list-item-del', TR: 'diff-table-row-del'},
  ins: {LI: 'diff-list-item-add', TR: 'diff-table-row-add'},
};

function markItems(root: Element, side: Side) {
  for (const item of root.querySelectorAll<HTMLElement>('li, tr')) {
    const walker = root.ownerDocument.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    let words = 0;
    let all = true;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      words++;
      if (!node.parentElement?.closest(`${side}.${HIGHLIGHT[side]}`)) {
        all = false;
        break;
      }
    }
    if (words && all) item.classList.add(ITEM_CLASS[side][item.tagName as 'LI' | 'TR']);
  }
}

/** The code element of a listing or literal block, if it holds only text. */
function plainCode(block: Element): Element | undefined {
  if (!block.matches('.listingblock, .literalblock')) return undefined;
  const pre = block.querySelector('pre');
  if (!pre) return undefined;
  const code = pre.querySelector(':scope > code') ?? pre;
  const plain = Array.from(code.childNodes).every(n => n.nodeType === Node.TEXT_NODE);
  return plain ? code : undefined;
}

function lineSpan(document: Document, className: string, content: (string | Node)[]) {
  const span = document.createElement('span');
  span.className = className;
  span.append(...content);
  return span;
}

// The words of a changed line. If the two lines have less than 2 common
// words, the whole line changed.
function lineWords(lineA: string, lineB: string, document: Document): [Node, Node] {
  const a = tokenizeCode(lineA);
  const b = tokenizeCode(lineB);
  const edits = diffSequences(a, b);
  const common = edits?.filter(e => e.op === 'common' && !isSpace(a[e.a])).length ?? 0;
  if (!edits || common < 2) {
    return [
      lineSpan(document, HIGHLIGHT.del, [lineA]),
      lineSpan(document, HIGHLIGHT.ins, [lineB]),
    ];
  }
  const partsA: (string | Node)[] = [];
  const partsB: (string | Node)[] = [];
  const push = (parts: (string | Node)[], side: Side | undefined, text: string) => {
    const last = parts[parts.length - 1];
    if (side && last instanceof Element && last.tagName === side.toUpperCase()) {
      last.textContent += text;
    } else if (!side && typeof last === 'string') {
      parts[parts.length - 1] = last + text;
    } else if (side) {
      const mark = document.createElement(side);
      mark.className = HIGHLIGHT[side];
      mark.textContent = text;
      parts.push(mark);
    } else {
      parts.push(text);
    }
  };
  for (const edit of edits) {
    if (edit.op === 'common') {
      push(partsA, undefined, a[edit.a]);
      push(partsB, undefined, b[edit.b]);
    } else if (edit.op === 'deleted') {
      push(partsA, 'del', a[edit.a]);
    } else {
      push(partsB, 'ins', b[edit.b]);
    }
  }
  return [
    lineSpan(document, 'diff-code-line-del', partsA),
    lineSpan(document, 'diff-code-line-add', partsB),
  ];
}

/** Highlights the lines that differ between two code elements. */
export function markCodeLines(codeA: Element, codeB: Element) {
  const document = codeA.ownerDocument;
  const linesA = (codeA.textContent ?? '').split('\n');
  const linesB = (codeB.textContent ?? '').split('\n');
  const outA: (string | Node)[] = [];
  const outB: (string | Node)[] = [];
  let gapA: number[] = [];
  let gapB: number[] = [];
  // Pairs the removed and the added lines between two common lines.
  const flush = () => {
    const pairs = pairItems(gapA.length, gapB.length, (i, j) =>
      pairScore(tokenizeCode(linesA[gapA[i]]), tokenizeCode(linesB[gapB[j]]), false)
    );
    for (const pair of pairs) {
      if (pair.op === 'modified') {
        const [a, b] = lineWords(linesA[gapA[pair.a]], linesB[gapB[pair.b]], document);
        outA.push(a);
        outB.push(b);
      } else if (pair.op === 'deleted') {
        outA.push(lineSpan(document, HIGHLIGHT.del, [linesA[gapA[pair.a]]]));
      } else {
        outB.push(lineSpan(document, HIGHLIGHT.ins, [linesB[gapB[pair.b]]]));
      }
    }
    gapA = [];
    gapB = [];
  };
  const edits = diffSequences(linesA, linesB) ?? [
    ...linesA.map((_, a) => ({op: 'deleted' as const, a})),
    ...linesB.map((_, b) => ({op: 'added' as const, b})),
  ];
  for (const edit of edits) {
    if (edit.op === 'common') {
      flush();
      outA.push(linesA[edit.a]);
      outB.push(linesB[edit.b]);
    } else if (edit.op === 'deleted') {
      gapA.push(edit.a);
    } else {
      gapB.push(edit.b);
    }
  }
  flush();
  const join = (parts: (string | Node)[]) =>
    parts.flatMap((part, i) => (i ? ['\n', part] : [part]));
  codeA.replaceChildren(...join(outA));
  codeB.replaceChildren(...join(outB));
}

/** Highlights the changes between two versions of one block. */
export function markModified(a: Element, b: Element) {
  const codeA = plainCode(a);
  const codeB = plainCode(b);
  if (codeA && codeB) {
    markCodeLines(codeA, codeB);
    const titleA = a.querySelector(':scope > .title');
    const titleB = b.querySelector(':scope > .title');
    if (titleA && titleB) markWords(titleA, titleB);
    return;
  }
  markWords(a, b);
  markItems(a, 'del');
  markItems(b, 'ins');
}
