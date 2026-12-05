// @vitest-environment jsdom
import {describe, expect, test} from 'vitest';
import type {DiffInfo} from '@gerritcodereview/typescript-api/diff';
import {renderAsciidoc} from '../src/asciidoc';
import {splitBlocks} from '../src/blocks';
import {asciidocRows, sideLines, type Row} from '../src/rows';

async function blocks(source: string) {
  const template = document.createElement('template');
  template.innerHTML = await renderAsciidoc(source);
  return splitBlocks(template.content, source.replace(/\n$/, '').split('\n'));
}

// A diff with one chunk per change, as Gerrit sends it.
function diffOf(a: string, b: string): DiffInfo {
  const linesA = a.replace(/\n$/, '').split('\n');
  const linesB = b.replace(/\n$/, '').split('\n');
  let prefix = 0;
  while (prefix < linesA.length && prefix < linesB.length && linesA[prefix] === linesB[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < linesA.length - prefix &&
    suffix < linesB.length - prefix &&
    linesA[linesA.length - 1 - suffix] === linesB[linesB.length - 1 - suffix]
  ) {
    suffix++;
  }
  const content = [];
  if (prefix) content.push({ab: linesA.slice(0, prefix)});
  const a2 = linesA.slice(prefix, linesA.length - suffix);
  const b2 = linesB.slice(prefix, linesB.length - suffix);
  if (a2.length || b2.length) content.push({...(a2.length && {a: a2}), ...(b2.length && {b: b2})});
  if (suffix) content.push({ab: linesA.slice(linesA.length - suffix)});
  return {content} as unknown as DiffInfo;
}

const summary = (rows: Row[]) =>
  rows.map(r =>
    [r.status, r.leftStartLine, r.leftEndLine, r.rightStartLine, r.rightEndLine]
      .filter(v => v !== undefined)
      .join(' ')
  );

describe('splitBlocks', () => {
  test('gives the title, each section title and each block', async () => {
    const source = `= Doc
:toc:

Preamble.

[[a]]
== Section A

Para one.

=== Sub

* item
`;
    const result = await blocks(source);
    expect(result.map(b => [b.kind, b.start, b.end, b.node.tagName])).toEqual([
      ['heading', 1, 4, 'H1'],
      ['paragraph', 4, 6, 'DIV'],
      ['heading', 6, 9, 'H2'],
      ['paragraph', 9, 11, 'DIV'],
      ['heading', 11, 13, 'H3'],
      ['ulist', 13, 14, 'DIV'],
    ]);
    expect(result[2].text).toBe('[[a]]\n== Section A');
  });

  test('gives the lines between its neighbors to a passthrough block', async () => {
    const source = '== A\n\n++++\n<p>raw</p>\n++++\n\nafter\n';
    const result = await blocks(source);
    expect(result.map(b => [b.kind, b.start, b.end])).toEqual([
      ['heading', 1, 3],
      ['passthrough', 3, 7],
      ['paragraph', 7, 8],
    ]);
    expect(result[1].node.textContent).toBe('raw');
  });

  test('keeps a block in a block in the outer block', async () => {
    const result = await blocks('[NOTE]\n====\nInner.\n\n* item\n====\n');
    expect(result.map(b => b.kind)).toEqual(['admonitionblock']);
  });
});

describe('asciidocRows', () => {
  const base = `= Title

== One

First paragraph of the section.

Second paragraph.

----
int a;
int b;
----
`;

  test('shows a file without change as unchanged rows', async () => {
    const rows = await asciidocRows(diffOf(base, base));
    expect(rows.every(r => r.status === 'unchanged')).toBe(true);
    expect(summary(rows)[0]).toBe('unchanged 1 2 1 2');
  });

  test('pairs a changed paragraph and highlights the changed words', async () => {
    const changed = base.replace('First paragraph', 'Initial paragraph');
    const rows = await asciidocRows(diffOf(base, changed));
    const modified = rows.filter(r => r.status === 'modified');
    expect(summary(modified)).toEqual(['modified 5 6 5 6']);
    expect(modified[0].leftHtml!.querySelector('del.diff-highlight-del')!.textContent).toBe('First');
    expect(modified[0].rightHtml!.querySelector('ins.diff-highlight-add')!.textContent).toBe('Initial');
  });

  test('ignores a change of line breaks in the highlight', async () => {
    const changed = base.replace('First paragraph of the section.', 'First paragraph\nof the section.');
    const rows = await asciidocRows(diffOf(base, changed));
    const modified = rows.find(r => r.status === 'modified')!;
    expect(modified.rightHtml!.querySelector('ins')).toBeNull();
  });

  test('shows added and removed blocks', async () => {
    const changed = base.replace('Second paragraph.\n\n', 'Second paragraph.\n\n.New\nAdded paragraph about nothing.\n\n');
    const rows = await asciidocRows(diffOf(base, changed));
    expect(summary(rows.filter(r => r.status !== 'unchanged'))).toEqual(['added 9 11']);
    const back = await asciidocRows(diffOf(changed, base));
    expect(summary(back.filter(r => r.status !== 'unchanged'))).toEqual(['deleted 9 11']);
  });

  test('highlights the changed lines of a code block', async () => {
    const changed = base.replace('int b;', 'int bb;\nint c;');
    const rows = await asciidocRows(diffOf(base, changed));
    const code = rows.find(r => r.status === 'modified')!;
    const right = code.rightHtml!.querySelector('code, pre')!;
    expect(right.textContent).toBe('int a;\nint bb;\nint c;');
    expect(right.querySelector('.diff-code-line-add ins')!.textContent).toBe('bb');
    expect(right.querySelector(':scope > .diff-highlight-add')!.textContent).toBe('int c;');
    expect(code.leftHtml!.querySelector('.diff-code-line-del del')!.textContent).toBe('b');
  });

  test('marks a new list item', async () => {
    const a = '* first item\n* second item\n';
    const b = '* first item\n* second item\n* third entry here\n';
    const rows = await asciidocRows(diffOf(a, b));
    expect(rows[0].status).toBe('modified');
    const items = rows[0].rightHtml!.querySelectorAll('li');
    expect([...items].map(li => li.className)).toEqual(['', '', 'diff-list-item-add']);
  });

  test('shows a new file as added rows', async () => {
    const rows = await asciidocRows({content: [{b: base.replace(/\n$/, '').split('\n')}]} as unknown as DiffInfo);
    expect(rows.every(r => r.status === 'added')).toBe(true);
    expect(rows.every(r => r.leftHtml === undefined)).toBe(true);
  });

  test('does not pair blocks of another kind', async () => {
    const changed = base.replace('Second paragraph.', '* Second paragraph.');
    const rows = await asciidocRows(diffOf(base, changed));
    expect(rows.filter(r => r.status !== 'unchanged').map(r => r.status)).toEqual(['deleted', 'added']);
  });
});

test('sideLines keeps the line count of skipped chunks', () => {
  const diff = {content: [{ab: ['a']}, {skip: 2}, {a: ['b'], b: ['c', 'd']}]} as unknown as DiffInfo;
  expect(sideLines(diff, 'a')).toEqual(['a', '', '', 'b']);
  expect(sideLines(diff, 'b')).toEqual(['a', '', '', 'c', 'd']);
});
