import type { CheckedText } from '../index.ts';

export interface NeutralVocabulary {
  readonly item: string;
  readonly holder: string;
  readonly link: string;
  readonly status: string;
}

export const PARCELS = { name: 'parcels', item: 'parcel', holder: 'depot', link: 'STORED_AT', status: 'shipMode', statusWords: 'ship mode' };

export const NEUTRAL_VOCABULARIES: readonly (NeutralVocabulary & { readonly name: string; readonly statusWords: string })[] = [
  PARCELS,
  { name: 'bookings', item: 'booking', holder: 'venue', link: 'HELD_AT', status: 'seatTier', statusWords: 'seat tier' },
];

/** A small text of two items, their holder and two links, with a read and a coverage line, in the words of a vocabulary. */
export function neutralText({ item, holder, link, status }: NeutralVocabulary): { readonly held: CheckedText; readonly cites: readonly string[] } {
  const entities = [['n1', item, 'Item A'], ['n2', item, 'Item B'], ['h', holder, 'Gamma']] as const;
  const links = [['e1', 'n1'], ['e2', 'n2']] as const;
  const lines = new Map<string, string>([...entities.map(([key, , title]) => [key, `${key}: ${title}`] as const), ...links.map(([key]) => [key, `${key}: ${link}`] as const), ['s1', 's1: read of lookup: 2 matches shown · exact'], ['c1', 'c1: view coverage: 3 entities shown']]);
  const end = (key: string): readonly [string, string] => {
    const found = entities.find(([own]) => own === key);
    return [found?.[1] ?? '', found?.[2] ?? ''];
  };
  const held: CheckedText = {
    text: [...lines.values()].join('\n'),
    keys: new Map([...lines.keys()].map((key) => [key, true])),
    lines,
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map<string, string>([...entities.map(([key, type]) => [key, `entity ${type}`] as const), ...links.map(([key]) => [key, `relationship ${link}`] as const)]),
    elementNames: new Map(entities.map(([key, , title]) => [key, [title]])),
    elementEnds: new Map<string, readonly (readonly [string, string])[]>([...entities.map(([key]) => [key, [end(key)]] as const), ...links.map(([key, to]) => [key, [end('h'), end(to)]] as const)]),
    readKeys: new Set(['s1', 'c1']),
    readElements: new Map([['s1', ['e1', 'e2']]]),
    rankedValues: new Map(['n1', 'n2'].map((key, index) => [key, [{ key: status, dataClass: 'string' }, { key: 'amountDue', dataClass: 'number', value: String(10 * (index + 1)) }]])),
    elementValues: new Map(['n1', 'n2'].map((key, index) => [key, [{ key: status, text: index === 0 ? 'north' : 'south', masked: false }, { key: 'amountDue', text: String(10 * (index + 1)), masked: false }]])),
  };
  const cites = ['n1', 'n2', 'h', 'e1', 'e2', 's1', 'c1'];
  return { held, cites };
}
