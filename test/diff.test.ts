import {describe, expect, test} from 'vitest';
import {
  diffSequences,
  distance,
  type Edit,
  pairItems,
  tokenizeCode,
  tokenizeWords,
} from '../src/diff';

// Applies the edit script: the common and added items give b back, the
// common and deleted items give a back.
function check<T>(a: T[], b: T[], edits: Edit[]) {
  const fromA = edits.filter(e => e.op !== 'added').map(e => a[(e as {a: number}).a]);
  const toB = edits.filter(e => e.op !== 'deleted').map(e => b[(e as {b: number}).b]);
  expect(fromA).toEqual(a);
  expect(toB).toEqual(b);
  for (const e of edits) {
    if (e.op === 'common') expect(a[e.a]).toBe(b[e.b]);
  }
}

function lcsLength<T>(a: T[], b: T[]): number {
  const dp = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

describe('diffSequences', () => {
  test('gives the shortest script on random sequences', () => {
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let run = 0; run < 300; run++) {
      const a = Array.from({length: Math.floor(random() * 12)}, () => Math.floor(random() * 4));
      const b = Array.from({length: Math.floor(random() * 12)}, () => Math.floor(random() * 4));
      const edits = diffSequences(a, b)!;
      check(a, b, edits);
      expect(edits.filter(e => e.op === 'common')).toHaveLength(lcsLength(a, b));
    }
  });

  test('handles empty sequences', () => {
    expect(diffSequences([], [])).toEqual([]);
    expect(diffSequences(['x'], [])).toEqual([{op: 'deleted', a: 0}]);
    expect(diffSequences([], ['x'])).toEqual([{op: 'added', b: 0}]);
  });

  test('gives up above the maximum cost', () => {
    const a = Array.from({length: 50}, (_, i) => `a${i}`);
    const b = Array.from({length: 50}, (_, i) => `b${i}`);
    expect(diffSequences(a, b, 20)).toBeUndefined();
    check(a, b, diffSequences(a, b, 100)!);
  });
});

describe('tokens and distance', () => {
  test('splits words, spaces and punctuation', () => {
    expect(tokenizeWords('Héllo, wörld 42!')).toEqual(['Héllo', ',', ' ', 'wörld', ' ', '42', '!']);
    expect(tokenizeCode('run --force <path>')).toEqual(['run', ' ', '--force', ' ', '<path>']);
  });

  test('is 0 for the same words, 1 for no common word', () => {
    expect(distance(tokenizeWords('a b c'), tokenizeWords('a  b\nc'))).toBe(0);
    expect(distance(tokenizeWords('one two'), tokenizeWords('three four'))).toBe(1);
  });

  test('ignores punctuation between words', () => {
    expect(distance(tokenizeWords('one, two.'), tokenizeWords('three, four.'))).toBe(1);
  });

  test('is low if one text extends the other', () => {
    const short = tokenizeWords('The job loads the file.');
    const long = tokenizeWords('The job loads the file, then it parses each line of the file again.');
    expect(distance(short, long)).toBeLessThan(0.6);
  });
});

describe('pairItems', () => {
  test('pairs in order, with deleted before added', () => {
    const score = (a: number, b: number) => (a === 1 && b === 0 ? 1.5 : -1);
    expect(pairItems(2, 2, score)).toEqual([
      {op: 'deleted', a: 0},
      {op: 'modified', a: 1, b: 0},
      {op: 'added', b: 1},
    ]);
  });

  test('keeps unpaired items', () => {
    expect(pairItems(1, 1, () => -1)).toEqual([
      {op: 'deleted', a: 0},
      {op: 'added', b: 0},
    ]);
  });
});
