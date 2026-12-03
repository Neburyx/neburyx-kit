import { words } from './lines.ts';
import { type CheckedText, type Sentence } from './types.ts';
import { numbersIn } from './numbers.ts';
import { KIND_FORMS, citedElements, flatten, termPattern, typesSent, withoutQuoted } from './absence.ts';
import { ESCAPED, namesOfElements, namesOfKey } from './counts.ts';
import { WB } from './ranking.ts';
import { identityOf } from './differ-same-share.ts';

/** The English words that make what follows a name's, or a thing's before it: `<thing> of <name>`, `<thing> held by <name>`. */
const BELONGING = '(?:of|belonging\\s+to|owned\\s+by|held\\s+by)';

/** A sentence without one of these ties nothing to a name this way, and is not read further. */
const MAY_BELONG = /['\u2019]|(?<![\p{L}])(?:of|belonging|owned|held)(?![\p{L}])/iu;

const LINK_WORD = /^(?:relationships?|links?)$/iu;

/**
 * Whether cited reads that count relationship ends back what a sentence says of the relationships of one of `holders`. Such a read says how many ends an entity has, never where they go: every entity the sentence names is one
 * a cited read counts, and the sentence states a number that a line counting this one holds.
 */
function countsBack(sentence: Sentence, assembled: CheckedText, holders: readonly string[], byName: ReadonlyMap<string, readonly string[]>): boolean {
  const reads = sentence.cites.flatMap((cite) => {
    const line = assembled.lines.get(cite) ?? '';
    const at = line.search(/relationship ends/iu);
    return assembled.readKeys?.has(cite) === true && at >= 0 ? [{ counts: numbersIn(line.slice(at), false, 'both'), of: assembled.readElements?.get(cite) ?? [] }] : [];
  });
  const own = reads.filter((read) => holders.some((key) => read.of.includes(key)));
  if (own.length === 0) return false;
  let rest = withoutQuoted(sentence.text);
  for (const name of namesOfElements(assembled).filter((each) => sentence.text.includes(each))) {
    const written = new RegExp(`${WB}${ESCAPED(name)}(?![\\p{L}\\p{N}_])`, 'gu');
    const named = byName.get(name);
    if (named !== undefined && rest.search(written) >= 0 && !named.some((key) => reads.some((read) => read.of.includes(key)))) return false;
    rest = rest.replace(written, ' ');
  }
  const stated = numbersIn(rest);
  return own.some((read) => read.counts.some((count) => stated.includes(count)));
}

/**
 * A sentence that ties a named entity to others by a possessive (`<name>'s <things>`, `<things> of <name>`), where the thing is a type of an element or a kind (an entity, a relationship), cites a relationship with that entity at
 * an end: a name found anywhere in what was sent shows nothing of what is said to be its own. Which relationship it is does not matter, and a property of the named entity (`<name>'s <property>`) is no such statement. A number said of the
 * entity's relationships is also backed by a cited read that counts its relationship ends (see `countsBack`).
 */
export function possessivesAreLinked(sentence: Sentence, assembled: CheckedText): boolean {
  const types = assembled.elementTypes;
  const cited = citedElements(sentence, assembled);
  if (types === undefined || cited.length === 0 || !MAY_BELONG.test(sentence.text)) return true;
  const entities = [...types].filter(([, type]) => type.startsWith('entity '));
  const things = [...new Set([...typesSent(assembled).map(({ word }) => word), ...(assembled.elementEnds === undefined ? [] : [...assembled.elementEnds.values()].flatMap((ends) => ends.map(([type]) => flatten(type)))), ...KIND_FORMS.map(([kind]) => kind), 'link'])];
  const thing = `(?:${things.map(termPattern).join('|')})`;
  const linked = new Set(cited.filter((key) => types.get(key)?.startsWith('relationship ') === true).flatMap((key) => assembled.elementEnds?.get(key) ?? []).map(identityOf));
  // the entities by name, read once: a name is looked for only where the sentence holds it
  const byName = new Map<string, string[]>();
  for (const [key] of entities) for (const name of namesOfKey(key, assembled)) byName.set(name, [...(byName.get(name) ?? []), key]);
  let left = withoutQuoted(sentence.text);
  for (const name of namesOfElements(assembled).filter((each) => sentence.text.includes(each))) {
    const holders = byName.get(name) ?? [];
    const written = new RegExp(`${WB}${ESCAPED(name)}(?![\\p{L}\\p{N}_])`, 'gu');
    const mentions = holders.length === 0 ? [] : [...left.matchAll(written)];
    // nothing is tied to the name where the sentence cites no element but the one named
    const untied = cited.some((key) => !holders.includes(key)) && !holders.some((key) => (assembled.elementEnds?.get(key) ?? []).some((end) => linked.has(identityOf(end))));
    const properties = holders.flatMap((key) => (assembled.rankedValues?.get(key) ?? []).map((entry) => flatten(entry.key)));
    for (const mention of untied ? mentions : []) {
      const after = flatten(left.slice(mention.index + name.length, mention.index + name.length + 80));
      const owns = new RegExp(`^['\u2019]s?(?![\\p{L}])\\s+(?:[\\p{L}\\p{N},.-]+\\s+){0,2}?(${thing})(?![\\p{L}\\p{N}_])`, 'iu').exec(after);
      const ownProperty = properties.some((property) => after.replace(/^['\u2019]s?\s+/u, '').startsWith(property));
      const belongs = new RegExp(`${WB}(${thing})\\s+${BELONGING}\\s+(?:the\\s+)?$`, 'iu').exec(flatten(left.slice(Math.max(0, mention.index - 80), mention.index)));
      const asserted = [ownProperty ? undefined : owns?.[1], belongs?.[1] === undefined || properties.includes(flatten(belongs[1])) ? undefined : belongs[1]].filter((word) => word !== undefined);
      if (asserted.some((word) => !(LINK_WORD.test(word) && countsBack(sentence, assembled, holders, byName)))) return false;
    }
    left = left.replace(written, (found) => ' '.repeat(found.length));
  }
  return true;
}
