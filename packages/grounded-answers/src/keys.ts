import type { CheckedText } from './types.ts';

const KEY = '[nerastm]\\d+';
const KEY_GROUP = new RegExp(`\\s*[(\\[]\\s*${KEY}(?:\\s*(?:,|;|and|&)\\s*${KEY})*\\s*[)\\]]`, 'gu');
const KEY_WORD = new RegExp(`(?<![\\p{L}\\p{N}_-])${KEY}(?![\\p{L}\\p{N}_-])`, 'u');

/**
 * The text of a sentence without the keys of the elements sent. A key in parentheses or brackets, alone or in a list (`(n1)`, `(n1, e2)`), is taken out with the space before it: the sentence reads the same without it.
 * A key anywhere else stands in the grammar for a name, so taking it out would leave a gap and the sentence is removed. A key that was not sent is not this check's: the name check removes it.
 */
export function withoutKeys(text: string, checked: CheckedText): { readonly text: string; readonly stripped: boolean } | undefined {
  const sentKey = (token: string): boolean => checked.keys.has(token);
  let stripped = false;
  const cleaned = text.replace(KEY_GROUP, (group) => {
    const inside = group.match(new RegExp(KEY, 'gu')) ?? [];
    if (!inside.every(sentKey)) return group;
    stripped = true;
    return '';
  });
  for (const word of text.replace(KEY_GROUP, ' ').match(new RegExp(KEY_WORD.source, 'gu')) ?? []) if (sentKey(word)) return undefined;
  const tidy = cleaned.trim();
  return tidy === '' || !/\p{L}/u.test(tidy) ? undefined : { text: stripped ? tidy : text, stripped };
}
