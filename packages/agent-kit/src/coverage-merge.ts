import { COUNT_SCOPES, MAX_COUNT_VALUE, type Coverage, type CountLabel } from '@neburyx-kit/contracts';

type Valued = Exclude<CountLabel, { quality: 'unknown' }>;

const unknownOf = (scope: string): CountLabel => ({ quality: 'unknown', scope });
const hasValue = (label: CountLabel): label is Valued => label.quality !== 'unknown';

/**
 * The sum of the counts of disjoint pages, labelled with the weakest quality that stays true: all exact stays exact, lower bounds and exacts give a lower bound, estimates and exacts give an
 * estimate, an estimate with a lower bound or any unknown gives unknown. A sum past the contract's ceiling is a lower bound at the ceiling, or unknown when an estimate is in it.
 */
export function sumLabels(labels: readonly CountLabel[], scope: string): CountLabel {
  const known = labels.filter(hasValue);
  if (known.length !== labels.length) return unknownOf(scope);
  const estimated = known.some((label) => label.quality === 'estimated');
  const lowerBound = known.some((label) => label.quality === 'lowerBound');
  if (estimated && lowerBound) return unknownOf(scope);
  let total = 0;
  for (const label of known) {
    total += label.value;
    if (total > MAX_COUNT_VALUE) return estimated ? unknownOf(scope) : { quality: 'lowerBound', value: MAX_COUNT_VALUE, scope };
  }
  return { quality: estimated ? 'estimated' : lowerBound ? 'lowerBound' : 'exact', value: total, scope };
}

/**
 * The coverage of several pages of one read, all of one scope. `retrieved` is summed. `notRetrieved` is the last page's value as a lower bound (what an earlier page counted beyond its entities
 * may have been retrieved since, so neither a sum nor an earlier value is safe), or unknown when the last page only estimated it. `uncounted` is the last page's: the read stops following pages
 * once a page has any, so every earlier page had none.
 */
export function mergeCoverage(pages: readonly Coverage[]): Coverage {
  const [first] = pages;
  const last = pages[pages.length - 1];
  if (first === undefined || last === undefined) throw new Error('no page to merge');
  if (pages.length === 1) return first;
  const known = hasValue(last.notRetrieved) && last.notRetrieved.quality !== 'estimated';
  return {
    scope: first.scope,
    retrieved: sumLabels(pages.map((page) => page.retrieved), first.scope),
    notRetrieved: known && hasValue(last.notRetrieved) ? { quality: 'lowerBound', value: last.notRetrieved.value, scope: COUNT_SCOPES.notRetrieved } : unknownOf(COUNT_SCOPES.notRetrieved),
    uncounted: last.uncounted,
  };
}
