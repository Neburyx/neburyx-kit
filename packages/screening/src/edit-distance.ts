export const MAX_DISTANCE = 2;

export interface BoundedDistance {
  /** The edit distance, or `undefined` when it is over the bound. */
  readonly distance: number | undefined;
  /** The cells of the table that were computed: at most (2 × bound + 1) × the longer length. */
  readonly cells: number;
}

/** The Levenshtein distance of two strings, computed in a band of `bound` on each side of the diagonal; over the bound it returns no distance. */
export function boundedDistance(left: string, right: string, bound: number = MAX_DISTANCE): BoundedDistance {
  const a = Array.from(left);
  const b = Array.from(right);
  if (Math.abs(a.length - b.length) > bound) return { distance: undefined, cells: 0 };
  const over = bound + 1;
  let cells = 0;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => (j <= bound ? j : over));
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Array<number>(b.length + 1).fill(over);
    if (i <= bound) row[0] = i;
    for (let j = Math.max(1, i - bound); j <= Math.min(b.length, i + bound); j += 1) {
      cells += 1;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(over, (previous[j - 1] ?? over) + cost, (previous[j] ?? over) + 1, (row[j - 1] ?? over) + 1);
    }
    previous = row;
  }
  const distance = previous[b.length] ?? over;
  return { distance: distance <= bound ? distance : undefined, cells };
}
