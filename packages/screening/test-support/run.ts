import { screen, type ScreenOptions, type ScreenResult, type ScreeningList, type ScreeningQuery } from '../src/index.ts';

/** Runs `screen` and returns its result, failing the test when the run was refused. */
export function run(lists: readonly ScreeningList[], query: ScreeningQuery, options?: ScreenOptions): ScreenResult {
  const outcome = screen(lists, query, options);
  if (!outcome.ok) throw new Error(`refused: ${outcome.code}`);
  return outcome.value;
}
