/** One weighted arc of a scenario's transition table, written by hand from the scenario: the node it leaves, the node it enters and its weight. */
export type Arc = readonly [from: number, to: number, weight: number];

/**
 * The stationary scores of a random walk with a restart, found by solving the linear system directly (Gaussian elimination with partial pivoting), not by iterating:
 * r = (1 - damping) / n + damping * (sum over arcs of r(source) * weight / outWeight(source) + (the scores of nodes with no outgoing arc) / n).
 */
export function stationary(size: number, arcs: readonly Arc[], damping: number): number[] {
  const outWeight = new Array<number>(size).fill(0);
  for (const [from, , weight] of arcs) outWeight[from] = (outWeight[from] ?? 0) + weight;
  const matrix = Array.from({ length: size }, (_, row) => Array.from({ length: size + 1 }, (_cell, column) => (column === size ? (1 - damping) / size : row === column ? 1 : 0)));
  const add = (row: number, column: number, amount: number): void => {
    const line = matrix[row];
    if (line !== undefined) line[column] = (line[column] ?? 0) - amount;
  };
  for (const [from, to, weight] of arcs) add(to, from, (damping * weight) / (outWeight[from] ?? 1));
  for (let source = 0; source < size; source += 1) {
    if ((outWeight[source] ?? 0) === 0) for (let row = 0; row < size; row += 1) add(row, source, damping / size);
  }
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(matrix[row]?.[column] ?? 0) > Math.abs(matrix[pivot]?.[column] ?? 0)) pivot = row;
    [matrix[column], matrix[pivot]] = [matrix[pivot] ?? [], matrix[column] ?? []];
    const lead = matrix[column]?.[column] ?? 1;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = (matrix[row]?.[column] ?? 0) / lead;
      const target = matrix[row];
      const source = matrix[column];
      if (target !== undefined && source !== undefined) for (let cell = column; cell <= size; cell += 1) target[cell] = (target[cell] ?? 0) - factor * (source[cell] ?? 0);
    }
  }
  return Array.from({ length: size }, (_, row) => (matrix[row]?.[size] ?? 0) / (matrix[row]?.[row] ?? 1));
}
