import type {DiffInfo} from '@gerritcodereview/typescript-api/diff';
import {renderAsciidoc} from './asciidoc';
import {type Block, splitBlocks} from './blocks';
import {diffSequences, pairItems, pairScore, tokenizeCode, tokenizeWords} from './diff';
import {markModified} from './inline';

/**
 * A row of the rich diff, in the shape that gr-diff-markdown-viewer of
 * Gerrit 3.15 renders (AlignedDiffRow). The content is a DOM element, which
 * Lit renders as it is. The end lines are inclusive.
 */
export interface Row {
  status: 'unchanged' | 'added' | 'deleted' | 'modified';
  leftHtml?: Element;
  rightHtml?: Element;
  leftStartLine?: number;
  leftEndLine?: number;
  rightStartLine?: number;
  rightEndLine?: number;
}

/** The lines of one side of the diff, as Gerrit rebuilds them. */
export function sideLines(diff: DiffInfo, side: 'a' | 'b'): string[] {
  const lines: string[] = [];
  for (const chunk of diff.content) {
    if (chunk.skip) {
      // Gerrit sends no content for the lines of a huge file that it skips.
      for (let i = 0; i < chunk.skip; i++) lines.push('');
    } else if (chunk.ab) {
      lines.push(...chunk.ab);
    } else {
      lines.push(...(chunk[side] ?? []));
    }
  }
  return lines;
}

async function blocksOf(lines: string[]): Promise<Block[]> {
  if (!lines.length) return [];
  const template = document.createElement('template');
  template.innerHTML = await renderAsciidoc(lines.join('\n') + '\n');
  return splitBlocks(template.content, lines);
}

function tokens(block: Block): string[] {
  return block.kind === 'listingblock' || block.kind === 'literalblock'
    ? tokenizeCode(block.text)
    : tokenizeWords(block.node.textContent ?? '');
}

function left(block: Block): Partial<Row> {
  return {leftHtml: block.node, leftStartLine: block.start, leftEndLine: block.end - 1};
}

function right(block: Block): Partial<Row> {
  return {rightHtml: block.node, rightStartLine: block.start, rightEndLine: block.end - 1};
}

/**
 * Aligns the blocks of the two sides. Blocks with the same source are
 * unchanged. Between them, a removed and an added block of the same kind
 * pair as a modified block if their words are close enough.
 */
export function alignBlocks(blocksA: Block[], blocksB: Block[]): Row[] {
  const rows: Row[] = [];
  let gapA: Block[] = [];
  let gapB: Block[] = [];
  const flush = () => {
    const tokensA = gapA.map(tokens);
    const tokensB = gapB.map(tokens);
    const alone = gapA.length === 1 && gapB.length === 1;
    const pairs = pairItems(gapA.length, gapB.length, (a, b) =>
      gapA[a].kind === gapB[b].kind ? pairScore(tokensA[a], tokensB[b], alone) : -1
    );
    for (const pair of pairs) {
      if (pair.op === 'modified') {
        markModified(gapA[pair.a].node, gapB[pair.b].node);
        rows.push({status: 'modified', ...left(gapA[pair.a]), ...right(gapB[pair.b])});
      } else if (pair.op === 'deleted') {
        rows.push({status: 'deleted', ...left(gapA[pair.a])});
      } else {
        rows.push({status: 'added', ...right(gapB[pair.b])});
      }
    }
    gapA = [];
    gapB = [];
  };
  const edits =
    diffSequences(
      blocksA.map(b => b.text),
      blocksB.map(b => b.text)
    ) ?? [
      ...blocksA.map((_, a) => ({op: 'deleted' as const, a})),
      ...blocksB.map((_, b) => ({op: 'added' as const, b})),
    ];
  for (const edit of edits) {
    if (edit.op === 'common') {
      flush();
      rows.push({status: 'unchanged', ...left(blocksA[edit.a]), ...right(blocksB[edit.b])});
    } else if (edit.op === 'deleted') {
      gapA.push(blocksA[edit.a]);
    } else {
      gapB.push(blocksB[edit.b]);
    }
  }
  flush();
  return rows;
}

/** The rows of the rich diff of an AsciiDoc file. */
export async function asciidocRows(diff: DiffInfo): Promise<Row[]> {
  const [blocksA, blocksB] = await Promise.all([
    blocksOf(sideLines(diff, 'a')),
    blocksOf(sideLines(diff, 'b')),
  ]);
  return alignBlocks(blocksA, blocksB);
}
