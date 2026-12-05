// Sequence diff, word tokens and similarity, for the rich diff of AsciiDoc.
// The rules follow the Markdown rich diff of Gerrit 3.15, so that both views
// pair and highlight the same kind of changes.

export type Edit =
  | {op: 'common'; a: number; b: number}
  | {op: 'deleted'; a: number}
  | {op: 'added'; b: number};

/**
 * The shortest edit script from `a` to `b` (Myers). Returns undefined if the
 * script needs more than `maxCost` insertions and deletions: the memory grows
 * with the square of that number.
 */
export function diffSequences<T>(
  a: readonly T[],
  b: readonly T[],
  maxCost = 2000
): Edit[] | undefined {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  const middle = myers(
    a.slice(prefix, a.length - suffix),
    b.slice(prefix, b.length - suffix),
    maxCost
  );
  if (!middle) return undefined;
  const edits: Edit[] = [];
  for (let i = 0; i < prefix; i++) edits.push({op: 'common', a: i, b: i});
  for (const edit of middle) {
    if (edit.op === 'common') {
      edits.push({op: 'common', a: edit.a + prefix, b: edit.b + prefix});
    } else if (edit.op === 'deleted') {
      edits.push({op: 'deleted', a: edit.a + prefix});
    } else {
      edits.push({op: 'added', b: edit.b + prefix});
    }
  }
  for (let i = 0; i < suffix; i++) {
    edits.push({
      op: 'common',
      a: a.length - suffix + i,
      b: b.length - suffix + i,
    });
  }
  return edits;
}

function myers<T>(a: readonly T[], b: readonly T[], maxCost: number): Edit[] | undefined {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxCost);
  const offset = max + 1;
  // v[offset + k]: the furthest x on diagonal k. trace[d] is a copy of v
  // before step d, for the diagonals -d - 1 to d + 1.
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
  }
  return undefined;
}

function backtrack(trace: Int32Array[], n: number, m: number): Edit[] {
  const edits: Edit[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const before = trace[d];
    const at = (k: number) => before[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      edits.push({op: 'common', a: x, b: y});
    }
    if (x === prevX) {
      edits.push({op: 'added', b: prevY});
    } else {
      edits.push({op: 'deleted', a: prevX});
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    edits.push({op: 'common', a: x, b: y});
  }
  return edits.reverse();
}

/** Words, runs of white space, and single punctuation characters. */
export function tokenizeWords(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu) ?? [];
}

/** Like tokenizeWords, but keeps `--option` and `<placeholder>` whole. */
export function tokenizeCode(text: string): string[] {
  return text.match(/<[\w.-]+>|--?[\w.-]+|\w+|\s+|[^\s\w]/g) ?? [];
}

export function isSpace(token: string): boolean {
  return /^\s+$/.test(token);
}

/**
 * The distance between two token lists, from 0 (same words) to 1 (no common
 * word). It ignores white space. If both lists have words, it ignores
 * punctuation too, so that commas and periods do not make two unrelated
 * sentences look alike. If one list extends the other, the distance is low.
 */
export function distance(a: readonly string[], b: readonly string[]): number {
  let wordsA = a.filter(t => !isSpace(t));
  let wordsB = b.filter(t => !isSpace(t));
  if (!wordsA.length && !wordsB.length) return 0;
  if (!wordsA.length || !wordsB.length) return 1;
  const isWord = (t: string) => /[\p{L}\p{N}_]/u.test(t);
  if (wordsA.some(isWord) || wordsB.some(isWord)) {
    wordsA = wordsA.filter(isWord);
    wordsB = wordsB.filter(isWord);
    if (!wordsA.length || !wordsB.length) return 1;
  }
  const edits = diffSequences(wordsA, wordsB);
  if (!edits) return 1;
  const common = edits.filter(e => e.op === 'common').length;
  const dice = 1 - (2 * common) / (wordsA.length + wordsB.length);
  const shorter = Math.min(wordsA.length, wordsB.length);
  const longer = Math.max(wordsA.length, wordsB.length);
  const overlap = 1 - common / shorter;
  if (common >= 3 && longer <= 5 * shorter && overlap <= 0.4) {
    return Math.min(dice, overlap);
  }
  return dice;
}

/** Above this distance, two blocks or lines are not two versions of one. */
export const MAX_DISTANCE = 0.6;

export type Pairing =
  | {op: 'modified'; a: number; b: number}
  | {op: 'deleted'; a: number}
  | {op: 'added'; b: number};

/**
 * Pairs the items of `a` with items of `b`, in order, to get the highest
 * total score. `score` is negative for two items that must not pair. The
 * result keeps the order of both lists, with a deleted item before an added
 * item at the same place.
 */
export function pairItems(
  countA: number,
  countB: number,
  score: (a: number, b: number) => number
): Pairing[] {
  const scores = Array.from({length: countA}, (_, a) =>
    Array.from({length: countB}, (__, b) => score(a, b))
  );
  // best[a][b]: the best total for the first a and the first b items.
  const best = Array.from({length: countA + 1}, () =>
    new Array<number>(countB + 1).fill(0)
  );
  for (let a = 1; a <= countA; a++) {
    for (let b = 1; b <= countB; b++) {
      let value = Math.max(best[a - 1][b], best[a][b - 1]);
      const s = scores[a - 1][b - 1];
      if (s >= 0) value = Math.max(value, best[a - 1][b - 1] + s);
      best[a][b] = value;
    }
  }
  // Walk back from the end. Leave an item unpaired if that loses nothing, so
  // that of two equal pairs, the first one wins.
  const result: Pairing[] = [];
  let a = countA;
  let b = countB;
  while (a > 0 || b > 0) {
    if (b > 0 && best[a][b - 1] >= best[a][b] - 1e-9) {
      result.push({op: 'added', b: --b});
    } else if (a > 0 && best[a - 1][b] >= best[a][b] - 1e-9) {
      result.push({op: 'deleted', a: --a});
    } else {
      result.push({op: 'modified', a: --a, b: --b});
    }
  }
  return result.reverse();
}

/**
 * The score of a pair of items with token lists `a` and `b`: above 1 if they
 * are two versions of one item. If each side has only this item, a pair with
 * any distance gets a low score, so that the view shows them side by side.
 */
export function pairScore(a: readonly string[], b: readonly string[], alone: boolean): number {
  const d = distance(a, b);
  if (d <= MAX_DISTANCE) return 2 - d;
  return alone ? 0.01 + 0.1 * (1 - d) : -1;
}
