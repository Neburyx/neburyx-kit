import { occursWhole, titleAndIdOf, words } from './lines.ts';
import { writes } from './differ-same-share.ts';
import { type CheckedText, type Sentence } from './types.ts';

/** The words a type's name is written with, lower case: `RECEIVED_BY` gives `received by`. */
export const elementTypeName = (elementType: string): string => elementType.replace(/^(?:entity|relationship) /u, '').toLowerCase().replaceAll('_', ' ').replace(/\s+/gu, ' ').trim();

/** The length of the name of the type, as the singular or the plural, that the text after a number opens with, whole, across any white space or underscore between its words; nothing when it opens with none. */
export function typeWordLength(after: string, name: string): number | undefined {
  if (name === '') return undefined;
  const parts = name.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  const last = parts.pop() ?? '';
  const forms = [last, `${last}s`, `${last}es`, ...(last.endsWith('y') ? [`${last.slice(0, -1)}ies`] : [])];
  const opening = new RegExp(`^\\s*${[...parts, `(?:${forms.join('|')})`].join('[\\s_]+')}(?![\\p{L}\\p{N}_-])`, 'iu').exec(after);
  return opening?.[0].length;
}

export const namesType = (after: string, name: string): boolean => typeWordLength(after, name) !== undefined;

/**
 * Words that say a number is about a population other than the elements the sentence cites: the whole source, what was not retrieved, shown or counted here, or a bound or an approximation. A fixed list of the code. A sentence with one of them
 * is never verified by counting its cited elements, because a cited subset says nothing of a total, of what was not retrieved, or of a bound.
 */
const OTHER_POPULATION = /(?<![\p{L}\p{N}_-])(?:in total|total|totals|overall|altogether|in all|source-wide|the (?:whole |entire )?(?:source|database)|not (?:yet )?(?:retrieved|loaded|shown|read|listed|counted)|unretrieved|hidden|remaining|further|additional|beyond|more|fewer|less|over|under|exceeds?|exceeding|at least|at most|up to|about|approximately|around|roughly|nearly|almost)(?![\p{L}\p{N}_-])/iu;

/** The titles and ids an element is named by: those the checked text carries for its key, or the ones its line writes. */
export const namesOfKey = (key: string, assembled: CheckedText): string[] => (assembled.elementNames?.get(key) ?? titleAndIdOf((assembled.lines.get(key) ?? '').normalize('NFC'))).map((name) => name.normalize('NFC'));

/** The titles and ids of the elements sent, the longest first. */
export const namesOfElements = (assembled: CheckedText): string[] => [...new Set([...assembled.lines.keys()].flatMap((key) => namesOfKey(key, assembled)))].filter((name) => name !== '').sort((first, second) => second.length - first.length);

export const ESCAPED = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export const BETWEEN_NAMES = '(?:[\\s,;&()]|(?<![\\p{L}\\p{N}_-])(?:and|to|through)(?![\\p{L}\\p{N}_-]))+';

/**
 * The text of a sentence outside the lists of names that belong to a count: the list that follows it (`Five ledgers, AC-1 to AC-5, …`, `Five ledgers (AC-1 to AC-5) …`) and the one that precedes it (`AC-1 to AC-5, five
 * ledgers, …`). A list has names joined by a comma, `and`, `to` or `through`; it opens right after the type word, or after a comma or a bracket, and ends before the count with a comma or a bracket, so that a name joined to the
 * count by `to` or `and` alone (`from five ledgers to AC-9`) is a subject or a target apart from it.
 */
function outsideTheList(before: string, rest: string, names: readonly string[]): string {
  if (names.length === 0) return `${before} ${rest}`;
  const name = `(?<![\\p{L}\\p{N}_-])(?:${names.map(ESCAPED).join('|')})(?![\\p{L}\\p{N}_-])`;
  const list = `${name}(?:${BETWEEN_NAMES}${name})*`;
  const following = new RegExp(`^[\\s,;:(]*${list}`, 'iu').exec(rest)?.[0].length ?? 0;
  const preceding = new RegExp(`${list}[\\s,;:)]*$`, 'iu').exec(before)?.[0].length ?? 0;
  return `${before.slice(0, before.length - preceding)} ${rest.slice(following)}`;
}

/**
 * Whether a number is the count of the elements the sentence cites that are of the type, or of the kind (entities, relationships, elements), the text after it names, less the elements of that type the sentence names
 * apart from the count, by title or id, as a subject or a target (`Five ledgers, AC-1 to AC-5, paid the ledger AC-9` counts five of six cited ledgers): the check counts the cited elements itself and invents no number. A count
 * that equals all the cited elements of the type stands too, since the number then equals what the sentence cites (`Four ledgers form a cycle from AC-1 back to AC-1`: the named ledger is one of the four).
 */
export function countsCitedElements(number: string, after: string, sentence: Sentence, assembled: CheckedText): boolean {
  const types = assembled.elementTypes;
  if (types === undefined || !/^\d+$/u.test(number) || OTHER_POPULATION.test(sentence.text.replace(/\s+/gu, ' '))) return false;
  const lines = new Set([...(assembled.readKeys ?? []), ...(assembled.descriptionKeys ?? [])]);
  const wanted = Number(number);
  const text = sentence.text.normalize('NFC');
  const tail = after.normalize('NFC');
  const counted = (named: string, ofType: (type: string) => boolean): boolean => {
    const end = typeWordLength(tail, named);
    if (end === undefined) return false;
    const outside = outsideTheList(text.slice(0, text.length - tail.length).replace(/\S+$/u, ''), tail.slice(end), namesOfElements(assembled));
    const matching = [...new Set(sentence.cites)].filter((key) => {
      const type = lines.has(key) ? undefined : types.get(key);
      return type !== undefined && ofType(type);
    });
    // a name that two of the cited elements share names none of them apart: it is the one name of the group the sentence counts
    const apart = (key: string): boolean => namesOfKey(key, assembled).some((name) => occursWhole(name, outside) && !matching.some((other) => other !== key && namesOfKey(other, assembled).includes(name)));
    return wanted > 0 && (matching.length === wanted || matching.filter((key) => !apart(key)).length === wanted);
  };
  const citedTypes = new Set([...new Set(sentence.cites)].flatMap((key) => (lines.has(key) || types.get(key) === undefined ? [] : [types.get(key) ?? ''])));
  // the entities that the cited elements are or join (a relationship that ends at an entity counts that entity once): a count through a relationship is exact when it equals how many distinct entities of the type there are among the cited ends, and no name is adjusted for
  const endsCited = sentence.cites.filter((key) => !lines.has(key)).flatMap((key) => assembled.elementEnds?.get(key) ?? []);
  const endsOf = (ofType: (entityType: string) => boolean): Set<string> => new Set(endsCited.filter(([type]) => ofType(type)).map(([type, id]) => `${type}\u0000${id}`));
  const citedEntities = (ofType: (entityType: string) => boolean): number => new Set([...sentence.cites].filter((key) => !lines.has(key) && types.get(key)?.startsWith('entity ') === true && ofType((types.get(key) ?? '').slice('entity '.length)))).size;
  // the cited relationships bring in entities that are not cited themselves: the ends are then the only population, and a count of the cited entities says nothing of them
  // a cited entity with no end data of its own leaves the population unknown: no count of entities is verified, so that no smaller count is kept
  const unknownEnds = assembled.elementEnds !== undefined && [...sentence.cites].some((key) => !lines.has(key) && types.get(key)?.startsWith('entity ') === true && assembled.elementEnds?.get(key) === undefined);
  const joinsMore = (ofType: (entityType: string) => boolean): boolean => unknownEnds || endsOf(ofType).size > citedEntities(ofType);
  const entityTypes = new Set(endsCited.map(([type]) => type));
  const countedEnds = (entityType: string): boolean => {
    const end = typeWordLength(tail, elementTypeName(`entity ${entityType}`));
    return !unknownEnds && end !== undefined && wanted > 0 && endsOf((type) => type === entityType).size === wanted;
  };
  const allEnds = endsOf(() => true);
  return (
    [...entityTypes].some(countedEnds) ||
    [...citedTypes].some((type) => !(type.startsWith('entity ') && joinsMore((entityType) => entityType === type.slice('entity '.length))) && counted(elementTypeName(type), (held) => held === type)) ||
    (!unknownEnds && typeWordLength(tail, 'entity') !== undefined && wanted > 0 && allEnds.size === wanted) ||
    (!joinsMore(() => true) && counted('entity', (held) => !held.startsWith('relationship '))) ||
    counted('relationship', (held) => held.startsWith('relationship ')) ||
    counted('element', () => true)
  );
}
