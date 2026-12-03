import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RankedProperty } from './index.ts';
import { removalNoteOf } from './removal-note.ts';
import { temporalKey } from './ordered.ts';

/** Two mappings' words: the rules are the same, every name comes from the mapping. */
const PACKS = [
  { name: 'dispatches', item: 'parcel', holder: 'depot', send: 'DISPATCHED', sender: 'dispatching', receive: 'STORED_BY', receiver: 'storing', receiverNoun: 'storer', peer: 'FORWARDED_TO', peerWord: 'forwarded', status: 'gradeLevel', statusWords: 'grade level', flag: 'isSharedLoad', flagWord: 'shared', at: 'loggedAt' },
  { name: 'samples', item: 'sample', holder: 'lab', send: 'SUBMITTED', sender: 'submitting', receive: 'ANALYSED_BY', receiver: 'analysing', receiverNoun: 'analyser', peer: 'COMPARED_TO', peerWord: 'compared', status: 'storageMode', statusWords: 'storage mode', flag: 'isSharedBench', flagWord: 'shared', at: 'collectedAt' },
] as const;

type Property = readonly [key: string, value: string | number | boolean | undefined, dataClass?: string, masked?: boolean];
interface Element {
  readonly key: string;
  readonly type: string;
  readonly title: string;
  readonly properties?: readonly Property[];
  /** The two ends of a relationship, as keys of entities. */
  readonly ends?: readonly [string, string];
}

function textOf(elements: readonly Element[], reads: Readonly<Record<string, { readonly line: string; readonly lists: readonly string[] }>> = {}): CheckedText {
  const valuesOf = (element: Element): string => (element.properties ?? []).flatMap(([key, value]) => (value === undefined ? [] : [` | ${key}: ${JSON.stringify(value)}`])).join('');
  const lines = new Map<string, string>(elements.map((element) => [element.key, `${element.key}: ${element.type}: ${element.title}${valuesOf(element)}`]));
  for (const [key, read] of Object.entries(reads)) lines.set(key, `${key}: ${read.line}`);
  const byKey = new Map(elements.map((element) => [element.key, element]));
  const identity = (key: string): readonly [string, string] => {
    const element = byKey.get(key);
    return [element?.type ?? '', element?.title ?? key];
  };
  const classOf = ([, value, dataClass]: Property): string => dataClass ?? (typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string');
  return {
    text: [...lines.values()].join('\n'),
    keys: new Map([...lines.keys()].map((key) => [key, true] as const)),
    lines,
    inexactCounts: [],
    unknownCountKeys: new Set(),
    elementTypes: new Map(elements.map((element) => [element.key, element.ends === undefined ? `entity ${element.type}` : `relationship ${element.type}`])),
    elementNames: new Map(elements.map((element) => [element.key, [element.title]])),
    elementEnds: new Map(elements.map((element) => [element.key, element.ends === undefined ? [identity(element.key)] : element.ends.map(identity)])),
    propertyKeys: new Map(elements.map((element) => [element.key, (element.properties ?? []).filter(([, value]) => value !== undefined).map(([key]) => key)])),
    rankedValues: new Map(
      elements.map((element) => [
        element.key,
        (element.properties ?? []).map((property): RankedProperty => {
          const [key, value, , masked] = property;
          const dataClass = classOf(property);
          const ordered = value === undefined || masked === true ? undefined : dataClass === 'number' ? String(value) : temporalKey(dataClass, String(value));
          return { key, dataClass, ...(ordered === undefined ? {} : { value: ordered }) };
        }),
      ]),
    ),
    elementValues: new Map(elements.map((element) => [element.key, (element.properties ?? []).flatMap(([key, value, , masked]) => (value === undefined ? [] : [{ key, text: String(value), masked: masked === true }]))])),
    readKeys: new Set(Object.keys(reads)),
    readElements: new Map(Object.entries(reads).map(([key, read]) => [key, read.lists])),
  };
}

const verdict = (held: CheckedText, text: string, cites: readonly string[]): string => {
  const judged = judgeSentences([{ text, cites: [...cites] }], held);
  return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? 'none');
};

describe.each(PACKS)('requests that elements differ, are the same or share something, in the words of the $name mapping', (pack) => {
  const { item, holder, status, statusWords, flag, flagWord, at } = pack;
  const items = `${item}s`;
  const holders = `${holder}s`;

  describe('about a property', () => {
    const element = (index: number, value: string | undefined, extra: readonly Property[] = [], masked = false): Element => ({
      key: `n${index}`,
      type: item,
      title: `Crate ${['Ash', 'Birch', 'Cedar', 'Dune'][index - 1] ?? ''}`,
      properties: [[status, value, undefined, masked], ...extra],
    });
    const held = (...values: (string | undefined)[]): CheckedText => textOf(values.map((value, index) => element(index + 1, value)));
    const two = ['n1', 'n2'];
    const three = ['n1', 'n2', 'n3'];

    it('keeps the same value only when every subject holds it, and the one stated', () => {
      const same = held('Rail', 'Rail', 'Rail');
      expect(verdict(same, `These three have the same ${statusWords}.`, three)).toBe('kept');
      expect(verdict(same, `These three have the same ${statusWords}, Rail.`, three)).toBe('kept');
      expect(verdict(same, `The three share the ${statusWords} "Rail".`, three)).toBe('kept');
      expect(verdict(same, `These three have the same ${statusWords}, and they are listed.`, three)).toBe('kept');
      expect(verdict(same, `These three have the same ${statusWords}, Sea.`, three)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail', 'Sea'), `These three have the same ${statusWords}.`, three)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail', 'Sea'), `Crate Ash and Crate Birch have the same ${statusWords}.`, three)).toBe('kept');
      expect(verdict(held('Rail', 'Rail', 'Sea'), `Crate Ash and Crate Cedar have the same ${statusWords}.`, three)).toBe('comparison');
    });

    it('takes a number of holders of a stated value: they are the subjects', () => {
      const mostly = held('Rail', 'Rail', 'Sea');
      expect(verdict(mostly, `The ${statusWords} Rail is shared by two of them.`, three)).toBe('kept');
      expect(verdict(mostly, `The ${statusWords} Rail is shared by several of them.`, three)).toBe('kept');
      expect(verdict(mostly, `The ${statusWords} Rail is shared by all three of them.`, three)).toBe('comparison');
      expect(verdict(mostly, `The ${statusWords} Sea is shared by several of them.`, three)).toBe('comparison');
      expect(verdict(mostly, `Crate Cedar and two others share the ${statusWords} Rail.`, three)).toBe('comparison');
    });

    it('reads different, differ, vary and each', () => {
      const mixed = held('Rail', 'Rail', 'Sea');
      const apart = held('Rail', 'Air', 'Sea');
      expect(verdict(apart, `These three have different ${statusWords}s.`, three)).toBe('kept');
      expect(verdict(mixed, `These three have different ${statusWords}s.`, three)).toBe('comparison');
      expect(verdict(mixed, `The ${statusWords}s vary.`, three)).toBe('kept');
      expect(verdict(mixed, `The ${statusWords}s differ.`, three)).toBe('comparison');
      expect(verdict(mixed, `Each of the ${statusWords}s varies.`, three)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail'), `The ${statusWords}s vary.`, two)).toBe('comparison');
      expect(verdict(apart, `Their ${statusWords}s differ from one another.`, three)).toBe('kept');
      expect(verdict(apart, `The ${statusWords}s differ: Rail and Air.`, three)).toBe('kept');
    });

    it('reads the listed negations and removes any other', () => {
      const apart = held('Rail', 'Air', 'Sea');
      const mixed = held('Rail', 'Rail', 'Sea');
      expect(verdict(apart, `No two of these three share a ${statusWords}.`, three)).toBe('kept');
      expect(verdict(mixed, `No two of these three share a ${statusWords}.`, three)).toBe('comparison');
      expect(verdict(apart, `None of these three share a ${statusWords}.`, three)).toBe('kept');
      expect(verdict(apart, `Crate Ash and Crate Birch do not have the same ${statusWords}.`, two)).toBe('kept');
      expect(verdict(mixed, `Crate Ash and Crate Birch do not have the same ${statusWords}.`, two)).toBe('comparison');
      expect(verdict(mixed, `These three do not all have the same ${statusWords}.`, three)).toBe('kept');
      expect(verdict(held('Rail', 'Rail'), `These two do not all have the same ${statusWords}.`, two)).toBe('comparison');
      expect(verdict(apart, `These three do not differ in ${statusWords}.`, three)).toBe('comparison');
      expect(verdict(apart, `Never have these three had the same ${statusWords}.`, three)).toBe('comparison');
    });

    it('compares the day of the one moment property, at one offset', () => {
      const moments = (...values: string[]): CheckedText => textOf(values.map((value, index): Element => ({ key: `n${index + 1}`, type: item, title: `Crate ${['Ash', 'Birch', 'Cedar'][index] ?? ''}`, properties: [[at, value, 'dateTime']] })));
      expect(verdict(moments('2031-03-14T22:40:00Z', '2031-03-14T02:15:00Z'), 'Both fall on the same day.', two)).toBe('kept');
      expect(verdict(moments('2031-03-14T22:40:00Z', '2031-03-15T02:15:00Z'), 'Both fall on the same day.', two)).toBe('comparison');
      expect(verdict(moments('2031-03-14T22:40:00Z', '2031-03-14T02:15:00+05:00'), 'Both fall on the same date.', two)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail'), 'Both fall on the same day.', two)).toBe('comparison');
    });

    it('reads the property after "in", and every value the sentence lists', () => {
      const apart = held('Rail', 'Air');
      for (const text of [`These two differ in ${statusWords}.`, `These two differ in their ${statusWords}.`, `The two vary in ${statusWords}.`]) expect(verdict(apart, text, two), text).toBe('kept');
      expect(verdict(held('Rail', 'Rail'), `These two are identical in ${statusWords}.`, two)).toBe('kept');
      expect(verdict(apart, `These two have different ${statusWords}s, Rail and Air.`, two)).toBe('kept');
      expect(verdict(apart, `These two have different ${statusWords}s, Rail and sea.`, two)).toBe('comparison');
    });

    it('holds a stated value of several words to a subject too', () => {
      const apart = held('Rail', 'cold store');
      expect(verdict(apart, `These two have different ${statusWords}s, rail and cold store.`, two)).toBe('kept');
      expect(verdict(apart, `These two have different ${statusWords}s, rail and loading dock.`, two)).toBe('comparison');
      for (const text of [`Crate Ash and Crate Birch use different ${statusWords}s: rail for Crate Ash and cold store for Crate Birch.`, `Crate Ash and Crate Birch have different ${statusWords}s: rail for Crate Ash, cold store for Crate Birch.`, `Crate Ash and Crate Birch use different ${statusWords}s: rail and cold store respectively.`]) expect(verdict(apart, text, two), text).toBe('kept');
      expect(verdict(apart, `Crate Ash and Crate Birch use different ${statusWords}s: railed for Crate Ash and cold store for Crate Birch.`, two)).toBe('comparison');
    });

    it('removes what it cannot test: a missing or masked value, one subject, a wrong number, an unnamed aspect', () => {
      expect(verdict(held('Rail', 'Rail', undefined), `These ${items} share the same ${statusWords}.`, three)).toBe('comparison');
      expect(verdict(textOf([element(1, 'R***'), element(2, 'R***', [], true)]), `Both have the same ${statusWords}.`, two)).toBe('comparison');
      expect(verdict(held('Rail'), `This one has the same ${statusWords}.`, ['n1'])).toBe('comparison');
      expect(verdict(held('Rail', 'Rail'), `These three have the same ${statusWords}.`, two)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail'), 'Both share the same colour.', two)).toBe('comparison');
      expect(verdict(held('Rail', 'Rail'), 'Both are alike.', two)).toBe('comparison');
      const mixedTypes = textOf([element(1, 'Rail'), { key: 'n2', type: holder, title: 'Harbor', properties: [[status, 'Rail']] }]);
      expect(verdict(mixedTypes, `They have the same ${statusWords}.`, two)).toBe('comparison');
    });

    it('takes a property’s own name for its true or false value, and nothing else of that name', () => {
      const one = (value: boolean): CheckedText => textOf([{ key: 'n1', type: item, title: 'Crate Ash', properties: [[flag, value]] }]);
      expect(verdict(one(false), `Crate Ash is not ${flagWord}.`, ['n1'])).toBe('kept');
      expect(verdict(one(true), `Crate Ash is not ${flagWord}.`, ['n1'])).toBe('comparison');
      expect(verdict(one(true), `Crate Ash is ${flagWord}.`, ['n1'])).toBe('kept');
      expect(verdict(one(false), `Crate Ash is ${flagWord}.`, ['n1'])).toBe('comparison');
      expect(verdict(held('Rail'), `Crate Ash is not ${flagWord}.`, ['n1'])).toBe('comparison');
    });
  });

  describe('about connected elements', () => {
    const entity = (key: string, type: string, title: string): Element => ({ key, type, title });
    const link = (key: string, type: string, from: string, to: string): Element => ({ key, type, ends: [from, to], title: `${type}: ${key}` });
    // Harbor dispatches three items; each is stored by a holder of its own
    const elements: readonly Element[] = [
      entity('n1', item, 'Crate Ash'), entity('n2', item, 'Crate Birch'), entity('n3', item, 'Crate Cedar'),
      entity('h0', holder, 'Harbor'), entity('h1', holder, 'Quarry'), entity('h2', holder, 'Meadow'), entity('h3', holder, 'Summit'),
      link('e1', pack.send, 'h0', 'n1'), link('e2', pack.send, 'h0', 'n2'), link('e3', pack.send, 'h0', 'n3'),
      link('e4', pack.receive, 'n1', 'h1'), link('e5', pack.receive, 'n2', 'h2'), link('e6', pack.receive, 'n3', 'h3'),
    ];
    const held = textOf(elements);
    const sends = ['e1', 'e2', 'e3', 'h0'];
    const receives = ['e4', 'e5', 'e6'];
    const all = [...sends, ...receives];

    it('keeps a shared or same connected element only when one is common to every subject', () => {
      expect(verdict(held, `Harbor handled Crate Ash, Crate Birch and Crate Cedar, so those three share that ${pack.sender} ${holder}.`, sends)).toBe('kept');
      expect(verdict(held, `These three have the same ${pack.sender} ${holder}, Harbor.`, sends)).toBe('kept');
      expect(verdict(held, `These three share a ${holder}.`, sends)).toBe('kept');
      expect(verdict(held, `These three share the same ${pack.receiver} ${holder}.`, all)).toBe('comparison');
      expect(verdict(held, `These three share the same ${holder}, Quarry.`, [...sends, 'h1'])).toBe('comparison');
      expect(verdict(held, `Crate Ash, Crate Birch and Crate Cedar share that one counterparty, Harbor.`, sends)).toBe('kept');
      expect(verdict(held, `These three share one counterparty.`, sends)).toBe('comparison');
      expect(verdict(held, `These four share a ${holder}.`, sends)).toBe('comparison');
      expect(verdict(held, `These three share a ${holder}.`, ['e1', 'h0'])).toBe('comparison');
    });

    it('takes a role word only for the relationship type it is made from', () => {
      expect(verdict(held, `Harbor handled them, so these three share that ${pack.receiverNoun}.`, sends)).toBe('comparison');
      expect(verdict(held, `These three share that backer, Harbor.`, sends)).toBe('comparison');
    });

    it('keeps a request of different connected elements only with every link of the subjects cited and the sentence limited to what it has', () => {
      expect(verdict(held, `In view, these three have different ${pack.receiver} ${holders}.`, receives)).toBe('kept');
      expect(verdict(held, `These three have different ${pack.receiver} ${holders}.`, receives)).toBe('kept');
      expect(verdict(held, `The ${items} have different ${pack.receiver} ${holders}.`, receives)).toBe('comparison');
      expect(verdict(held, `These three have different ${pack.receiver} ${holders} in view.`, receives)).toBe('kept');
      expect(verdict(held, `None of these three share a ${pack.receiver} ${holder} in view.`, receives)).toBe('kept');
      expect(verdict(held, `None of these three share a ${pack.receiver} ${holder}.`, receives)).toBe('kept');
      expect(verdict(held, `None of the three ${items} share a ${pack.receiver} ${holder}.`, receives)).toBe('comparison');
      expect(verdict(held, `None of these three share a ${pack.receiver} ${holder} among those read.`, receives)).toBe('kept');
      expect(verdict(held, `These three have different ${pack.receiver} ${holders} among those read.`, receives)).toBe('kept');
      expect(verdict(held, `None of these three share a ${pack.sender} ${holder} in view.`, sends)).toBe('comparison');
      // one receiving link of a subject is not cited
      expect(verdict(textOf([...elements, link('e7', pack.receive, 'n1', 'h2')]), `None of these three share a ${pack.receiver} ${holder} in view.`, receives)).toBe('comparison');
      expect(verdict(textOf([...elements, link('e7', pack.receive, 'n1', 'h2')]), `None of these three share a ${pack.receiver} ${holder} in view.`, [...receives, 'e7'])).toBe('comparison');
    });

    it('removes a request of difference or of one in common that rests on a read that is not exact, and takes pointing words only where no read listed the links', () => {
      const listedBy = (finding: string, unknown: readonly string[] = []): CheckedText => ({ ...textOf(elements, { s1: { line: `read of probe: ${finding}`, lists: receives } }), unknownCountKeys: new Set(unknown) });
      const scoped = `None of these three share a ${pack.receiver} ${holder} among those read.`;
      const pointed = `None of these three share a ${pack.receiver} ${holder}.`;
      const cites = [...receives, 's1'];
      expect(verdict(listedBy('3 matches shown · exact'), scoped, cites)).toBe('kept');
      // the check is not told how a read was filtered: pointing at three is not enough once a read listed the links
      expect(verdict(listedBy('3 matches shown · exact'), pointed, cites)).toBe('comparison');
      expect(verdict(listedBy('3 matches shown · lower bound'), scoped, cites)).toBe('comparison');
      expect(verdict(listedBy('3 matches shown · not exact'), scoped, cites)).toBe('comparison');
      expect(verdict(listedBy('count not known · exact', ['s1']), scoped, cites)).toBe('comparison');
      // the read counts though the sentence does not cite it
      expect(verdict(listedBy('3 matches shown · lower bound'), scoped, receives)).toBe('comparison');
    });

    it('counts the connected elements themselves when they are what differs', () => {
      expect(verdict(held, `These three ${pack.receiver} ${holders} are different from each other.`, receives)).toBe('kept');
      expect(verdict(held, `These three ${pack.receiver} ${holders} are different.`, ['h1', 'h2', 'h3'])).toBe('kept');
      expect(verdict(held, `The ${pack.receiver} ${holders} differ.`, receives)).toBe('kept');
      expect(verdict(held, `Those went to Quarry, Meadow and Summit, which are different ${holders}.`, [...receives, 'h1', 'h2', 'h3'])).toBe('kept');
      expect(verdict(held, `These four ${pack.receiver} ${holders} are different.`, receives)).toBe('comparison');
      expect(verdict(held, `The ${pack.sender} ${holders} differ.`, sends)).toBe('comparison');
    });

    it('takes the type of the subjects from the clause of the request, not from a type another clause names', () => {
      expect(verdict(held, `These went to Quarry, Meadow and Summit, which are different ${holders}, so none of them share a ${pack.receiverNoun} among those read.`, [...receives, 'h1', 'h2', 'h3'])).toBe('kept');
    });

    it('takes every name that speaks of a subject as one, and removes a request in which another stands in for it', () => {
      const shared = textOf([...elements.filter((each) => each.ends === undefined), link('e1', pack.send, 'h1', 'n1'), link('e2', pack.send, 'h3', 'n1'), link('e3', pack.send, 'h2', 'n2')]);
      // Summit shares with Quarry; Meadow, which is named, does not, though Summit could stand in for it
      expect(verdict(shared, `Quarry and Meadow share the same ${item}.`, ['h1', 'h3', 'n1', 'e1', 'e2'])).toBe('comparison');
      const peers = textOf([entity('a', holder, 'Fjord'), entity('b', holder, 'Lagoon'), entity('c', holder, 'Harbor'), link('e6', pack.peer, 'a', 'c'), link('e7', pack.peer, 'b', 'c')]);
      expect(verdict(peers, `Harbor and Lagoon ${pack.peerWord} to the same ${holder}.`, ['a', 'b', 'c', 'e6', 'e7'])).toBe('comparison');
      expect(verdict(peers, `Fjord and Lagoon ${pack.peerWord} to the same ${holder}.`, ['a', 'b', 'c', 'e6', 'e7'])).toBe('kept');
    });

    it('keeps a shared entity named with no type word, and tests it', () => {
      expect(verdict(held, 'Crate Ash, Crate Birch and Crate Cedar have Harbor in common.', [...sends, 'n1', 'n2', 'n3'])).toBe('kept');
      expect(verdict(held, 'Harbor is common to Crate Ash, Crate Birch and Crate Cedar.', [...sends, 'n1', 'n2', 'n3'])).toBe('kept');
      expect(verdict(held, 'Crate Ash, Crate Birch and Crate Cedar share Harbor.', [...sends, 'n1', 'n2', 'n3'])).toBe('kept');
      expect(verdict(held, 'Crate Ash, Crate Birch and Crate Cedar share Quarry.', [...all, 'n1', 'n2', 'n3', 'h1'])).toBe('comparison');
    });

    it('takes the same or different connected entities in the plural as a request of every one of every subject', () => {
      const lopsided = textOf([entity('a', holder, 'Fjord'), entity('b', holder, 'Lagoon'), entity('d', item, 'Crate Dune'), entity('e', item, 'Crate Elm'), link('e1', pack.send, 'a', 'd'), link('e2', pack.send, 'a', 'e'), link('e3', pack.send, 'b', 'e')]);
      const cites = ['a', 'b', 'd', 'e', 'e1', 'e2', 'e3'];
      for (const text of [`Fjord and Lagoon have the same ${items}.`, `Fjord and Lagoon have identical ${items}.`, `In view, the ${items} of Fjord and Lagoon are different.`, `In view, Fjord and Lagoon have ${items} that differ.`, `In view, the ${items} Fjord and Lagoon have are distinct.`]) expect(verdict(lopsided, text, cites), text).toBe('comparison');
    });

    it('reads a type whose name ends in an s as one entity, not several', () => {
      const place = `${holder}ss`;
      const both = textOf([entity('a', item, 'Crate Ash'), entity('b', item, 'Crate Birch'), entity('d', place, 'Quarry'), entity('e', place, 'Meadow'), link('e1', pack.send, 'a', 'd'), link('e2', pack.send, 'b', 'd'), link('e3', pack.send, 'a', 'e')]);
      expect(verdict(both, `Crate Ash and Crate Birch have the same ${place}, Quarry.`, ['a', 'b', 'd', 'e1', 'e2'])).toBe('kept');
    });

    it('keeps a shared entity named before it is said to be shared, and tests it', () => {
      expect(verdict(held, 'Harbor is shared by Crate Ash, Crate Birch and Crate Cedar.', [...sends, 'n1', 'n2', 'n3'])).toBe('kept');
      expect(verdict(held, 'Quarry is shared by Crate Ash, Crate Birch and Crate Cedar.', [...all, 'n1', 'n2', 'n3', 'h1'])).toBe('comparison');
    });

    it('does not take pointing words for a limit where the view states that not all of it was retrieved', () => {
      const partial = (line: string): CheckedText => textOf(elements, { c1: { line: `view coverage: ${line}`, lists: [] } });
      const text = `None of these three share a ${pack.receiver} ${holder}.`;
      expect(verdict(partial('7 entities shown · 0 not yet retrieved'), text, receives)).toBe('kept');
      expect(verdict(partial('7 entities shown · ≥ 40 not yet retrieved (lower bound)'), text, receives)).toBe('comparison');
      expect(verdict(partial('7 entities shown · ≥ 40 not yet retrieved (lower bound)'), `${text.slice(0, -1)} in view.`, receives)).toBe('kept');
    });

    it('keeps the only shared element when exactly one is joined to two or more subjects, over every link of them', () => {
      expect(verdict(held, `The only shared ${holder} in this sample is Harbor.`, all)).toBe('kept');
      expect(verdict(held, `The only shared ${holder} in this sample is Quarry.`, [...all, 'h1'])).toBe('comparison');
      expect(verdict(held, `The only shared ${holder} is Harbor.`, all)).toBe('comparison');
      expect(verdict(held, `The only shared ${holder} among those read is Harbor.`, all)).toBe('kept');
      expect(verdict(held, `The only shared ${holder} in this sample is Harbor.`, sends)).toBe('comparison');
      const twoShared = textOf([...elements, link('e7', pack.receive, 'n1', 'h2')]);
      expect(verdict(twoShared, `The only shared ${holder} in this sample is Harbor.`, [...all, 'e7'])).toBe('comparison');
    });

    it('takes a relationship type whose two ends are one entity type, and relationships as the subject', () => {
      const peers = textOf([
        entity('a', holder, 'Fjord'), entity('b', holder, 'Lagoon'), entity('c', holder, 'Harbor'), entity('d', holder, 'Quarry'),
        link('e1', pack.peer, 'a', 'c'), link('e2', pack.peer, 'b', 'c'), link('e3', pack.peer, 'a', 'b'), link('e4', pack.peer, 'a', 'd'),
      ]);
      expect(verdict(peers, `Fjord and Lagoon ${pack.peerWord} to the same ${holder}, Harbor.`, ['a', 'b', 'c', 'e1', 'e2'])).toBe('kept');
      expect(verdict(peers, `Fjord and Lagoon ${pack.peerWord} to the same ${holder}, Quarry.`, ['a', 'b', 'd', 'e1', 'e2'])).toBe('comparison');
      expect(verdict(peers, `Fjord has three relationships, each to a different ${holder}.`, ['a', 'e1', 'e3', 'e4'])).toBe('kept');
      expect(verdict(peers, `Harbor and Lagoon are reached by two relationships, each to a different ${holder}.`, ['e1', 'e2'])).toBe('comparison');
    });

    it('compares the kind of link', () => {
      expect(verdict(held, 'These have the same kind of link.', ['e1', 'e2'])).toBe('kept');
      expect(verdict(held, 'These have the same kind of link.', ['e1', 'e4'])).toBe('comparison');
      expect(verdict(held, 'This has the same kind of link.', ['e1'])).toBe('comparison');
    });

    it('does not join elements through a derived relationship', () => {
      const derived = textOf([entity('a', holder, 'Fjord'), entity('b', holder, 'Lagoon'), link('e1', 'rule-7', 'a', 'b')]);
      expect(verdict(derived, `Fjord and Lagoon share an ${item}.`, ['a', 'b', 'e1'])).toBe('comparison');
    });
  });

  describe('sentences that use the words and request nothing', () => {
    const held = textOf(
      [
        { key: 'n1', type: item, title: 'Crate Ash', properties: [[status, 'Rail']] },
        { key: 'n2', type: item, title: 'Crate Birch', properties: [[status, 'Sea']] },
        { key: 'h0', type: holder, title: 'Same Week Haulers' },
      ],
      { s1: { line: `read of ${holders}-in-the-same-zone: 0 matches shown · exact`, lists: [] }, c1: { line: 'view coverage: 3 entities shown · no relationship listed', lists: [] } },
    );

    it('judges as before a clause that says it cannot be told, and still tests the other clauses', () => {
      for (const text of [
        `The view does not show whether they share a ${holder}.`,
        `I cannot say whether any two share a ${holder}.`,
        `With no relationship shown, shared ${holders} cannot be seen.`,
        `No shared ${holder} is shown.`,
      ]) expect(verdict(held, text, ['c1']), text).toBe('kept');
      expect(verdict(held, `The view does not show their ${holders}, and these two have the same ${statusWords}.`, ['n1', 'n2', 'c1'])).toBe('comparison');
      expect(verdict(held, `These two do not share a ${holder}.`, ['n1', 'n2'])).toBe('comparison');
    });

    it('tests "the same" where the cited links reach a second entity of the type, though one alone is cited', () => {
      const linked = (second: string): CheckedText =>
        textOf([
          { key: 'a', type: item, title: 'Crate Ash' }, { key: 'b', type: item, title: 'Crate Birch' }, { key: 'd', type: holder, title: 'Quarry' }, { key: 'e', type: holder, title: 'Meadow' },
          { key: 'e1', type: pack.send, title: 'one', ends: ['a', 'd'] }, { key: 'e2', type: pack.send, title: 'two', ends: ['b', second] },
        ]);
      const text = `The same ${holder} is joined to Crate Ash and Crate Birch.`;
      const cites = ['a', 'b', 'd', 'e1', 'e2'];
      expect(verdict(linked('e'), text, cites)).toBe('comparison');
      expect(verdict(linked('d'), text, cites)).toBe('kept');
    });

    it('does not take a negated verb that another assertion carries for a clause that cannot tell', () => {
      expect(verdict(held, `These two share a ${holder} and its steward is not known.`, ['n1', 'n2', 'c1'])).toBe('comparison');
      expect(verdict(held, `The view does not show their stewards and these two share a ${holder}.`, ['n1', 'n2', 'c1'])).toBe('comparison');
    });

    it('tests a request that a later negated verb does not take as its subject', () => {
      expect(verdict(held, `These two have the same ${statusWords} whose steward is not known.`, ['n1', 'n2', 'c1'])).toBe('comparison');
      expect(verdict(held, `These two have the same steward not yet retrieved.`, ['n1', 'n2', 'c1'])).toBe('comparison');
      expect(verdict(held, 'Crate Ash and Crate Birch differ in a way not yet established.', ['n1', 'n2', 'c1'])).toBe('comparison');
      expect(verdict(held, `The view is coverage only, so shared ${holder}s cannot be seen.`, ['c1'])).toBe('kept');
      expect(verdict(held, `No shared ${holder} can be shown.`, ['c1'])).toBe('kept');
    });

    it('reads no request in a name, a quoted text or a restated read, and removes any other request that cites no element', () => {
      expect(verdict(held, 'Same Week Haulers is listed.', ['h0'])).toBe('kept');
      expect(verdict(held, `The read of ${holders} in the same zone returned 0 matches shown, exact.`, ['s1'])).toBe('kept');
      expect(verdict(held, 'The same read lists no relationship.', ['s1', 'c1'])).toBe('kept');
      expect(verdict(held, `These all share a ${holder}.`, ['s1'])).toBe('comparison');
    });

    it('takes "the same" that opens a sentence for the one cited element of a type, and tests it with two', () => {
      expect(verdict(held, `The same ${item} is listed.`, ['n1'])).toBe('kept');
      expect(verdict(held, `The same ${item} is listed.`, ['n1', 'n2'])).toBe('comparison');
      expect(verdict(held, `The same ${item} is listed with the same ${statusWords} as Crate Birch.`, ['n1', 'n2'])).toBe('comparison');
    });
  });
});

describe('a sentence that opens with a word that turns it', () => {
  const held = textOf([
    { key: 'n1', type: 'bundle', title: 'Crate Ash', properties: [['route', 'east'], ['weightKg', 5]] },
    { key: 'n2', type: 'bundle', title: 'Crate Birch', properties: [['route', 'east'], ['weightKg', 15]] },
  ]);

  it.each([
    'But they share the route east.',
    'But both have the same route.',
    'Although the weightKg values differ, both share a route.',
    'And yet they share a route.',
    'Crate Ash has weightKg 5. But the two share the route east.',
    'Crate Ash and Crate Birch differ in weightKg but share the route east.',
    'But, although, but they are alike.',
    'but but but same',
  ])('is judged, and the check comes back: %s', (text) => {
    expect(['kept', 'comparison', 'name', 'number', 'citation']).toContain(verdict(held, text, ['n1', 'n2']));
  });
});

describe.each(PACKS)('the sentences a live run wrote, in the words of the $name mapping', (pack) => {
  const { item, holder, status, statusWords, flag } = pack;
  const items = `${item}s`;
  const holders = `${holder}s`;
  const entity = (key: string, type: string, title: string, properties: readonly Property[] = []): Element => ({ key, type, title, properties });
  const link = (key: string, type: string, from: string, to: string): Element => ({ key, type, ends: [from, to], title: `${type}: ${key}` });
  const receiver = pack.receiver;
  const partial = { c1: { line: 'view coverage: 6 entities shown · \u2265 40 not yet retrieved (lower bound)', lists: [] } };
  const elements = (to: readonly [string, string, string], second: string): readonly Element[] => [
    entity('n1', item, 'Crate Ash', [[status, 'Rail'], ['carrier', 'overnight van'], ['weightKg', 5]]),
    entity('n2', item, 'Crate Birch', [[status, 'Rail'], ['carrier', second], ['weightKg', 15]]),
    entity('n3', item, 'Crate Cedar', [[status, 'Rail'], ['carrier', 'overnight van'], ['weightKg', 25]]),
    entity('n4', item, 'Crate Dune', [['carrier', 'hub'], ['weightKg', 35]]),
    entity('h1', holder, 'Quarry'), entity('h2', holder, 'Meadow'),
    link('e1', pack.receive, 'n1', to[0]), link('e2', pack.receive, 'n2', to[1]), link('e3', pack.receive, 'n3', to[2]),
  ];
  const one = textOf(elements(['h1', 'h1', 'h1'], 'cold store'), partial);
  const two = textOf(elements(['h1', 'h2', 'h1'], 'cold store'), partial);
  const links = ['e1', 'e2', 'e3'];

  it('takes a denied difference for a request of sameness, kept when the cites show one connected entity', () => {
    for (const text of [`The ${receiver} ${holders} do not differ across these three.`, `The ${receiver} ${holder} does not differ among these three.`, `These three do not have different ${receiver} ${holders}.`]) {
      expect(verdict(one, text, links), text).toBe('kept');
      expect(verdict(two, text, links), text).toBe('comparison');
    }
    const both = `Each of the three is received by the same ${holder}, Quarry, so among those in view the ${receiver} ${holder} does not differ.`;
    expect(verdict(one, both, [...links, 'h1', 'n1', 'n2', 'n3'])).toBe('kept');
    expect(verdict(two, both, [...links, 'h1', 'n1', 'n2', 'n3'])).toBe('comparison');
  });

  it('takes a denied difference of a property for sameness, and leaves "not all different" unread', () => {
    const same = ['n1', 'n2', 'n3'];
    expect(verdict(one, `The ${statusWords}s do not differ across these three.`, same)).toBe('kept');
    expect(verdict(one, `No two of these three differ in ${statusWords}.`, same)).toBe('kept');
    expect(verdict(one, 'These three do not differ in carrier.', same)).toBe('comparison');
    expect(verdict(one, `These three do not all differ in ${statusWords}.`, same)).toBe('comparison');
  });

  it('tests each property of "differ in A, B and C" by itself, and the examples as values', () => {
    const all = ['n1', 'n2', 'n3', 'n4'];
    const said = (examples: string): string => `They differ in carrier (${examples}) and weightKg.`;
    expect(verdict(one, said('overnight van, cold store, hub'), all)).toBe('kept');
    expect(verdict(one, 'They differ in weightKg (for example 5, 15) and carrier.', all)).toBe('kept');
    // one property that does not differ makes the sentence false
    expect(verdict(one, `They differ in carrier and ${statusWords}.`, ['n1', 'n2', 'n3'])).toBe('comparison');
    expect(verdict(one, `They differ in ${statusWords}, carrier and weightKg.`, ['n1', 'n2', 'n3'])).toBe('comparison');
    // an example that no element holds is false; one held only by an element not cited is passed over
    expect(verdict(one, said('overnight van, pallet'), all)).toBe('comparison');
    expect(verdict(one, said('overnight van, hub'), ['n1', 'n2', 'n3'])).toBe('kept');
    // a property that is not shown by a cited element, or a name that is no property
    expect(verdict(one, `They differ in carrier and ${flag}.`, all)).toBe('comparison');
    expect(verdict(one, 'They differ in carrier and colour.', all)).toBe('comparison');
    // every cited value the same: "differ in" and "vary in" are both false
    const alike = ['n1', 'n2', 'n3'];
    for (const text of [`They differ in ${statusWords}.`, `These three vary in ${statusWords}.`, `They differ in their ${statusWords} (Rail).`, `These differ in ${statusWords} and weightKg.`]) expect(verdict(one, text, alike), text).toBe('comparison');
    // two of them unequal is enough for "differ in" and "vary in"
    for (const text of ['They differ in carrier.', 'These four vary in carrier.']) expect(verdict(one, text, all), text).toBe('kept');
    expect(verdict(one, 'Each of the four differs in carrier.', all)).toBe('comparison');
    // the list ends where the sentence goes on to another assertion, which is judged by itself
    for (const text of ['Crate Ash and Crate Birch differ in weightKg and both are listed.', 'Crate Ash and Crate Birch differ in weightKg and were both read.', `Crate Ash and Crate Birch differ in weightKg and use the same ${statusWords}.`, `Crate Ash and Crate Birch differ in weightKg but share the ${statusWords} Rail.`]) expect(verdict(one, text, ['n1', 'n2']), text).toBe('kept');
    expect(verdict(one, 'Crate Ash and Crate Cedar differ in weightKg but share the carrier hub.', ['n1', 'n3'])).toBe('comparison');
    expect(verdict(one, 'Crate Ash and Crate Birch differ in weightKg and colour.', ['n1', 'n2'])).toBe('comparison');
    // a figure written with a separator of thousands is one example
    const large = textOf([{ key: 'n1', type: item, title: 'Crate Ash', properties: [['weightKg', 3000]] }, { key: 'n2', type: item, title: 'Crate Birch', properties: [['weightKg', 7400]] }]);
    expect(verdict(large, 'Crate Ash and Crate Birch differ in weightKg (3,000 and 7,400).', ['n1', 'n2'])).toBe('kept');
    expect(verdict(large, 'Crate Ash and Crate Birch differ in weightKg (3,000, 7,400).', ['n1', 'n2'])).toBe('kept');
    // a denial reaches only the word it denies
    for (const text of [`No two of these three have the same weightKg and they differ in ${statusWords}.`, `None of these three share an weightKg and they differ in ${statusWords}.`]) expect(verdict(one, text, alike), text).toBe('comparison');
    // a word that introduces the next item does not end the list
    for (const text of [`Crate Ash and Crate Cedar differ in weightKg and also in ${statusWords}.`, `Crate Ash and Crate Cedar differ in weightKg and also ${statusWords}.`, `Crate Ash and Crate Cedar differ in weightKg, and each in ${statusWords}.`, `Crate Ash and Crate Cedar differ in weightKg and one ${statusWords}.`, 'Crate Ash and Crate Cedar differ in weightKg and in the colour of the label.']) expect(verdict(one, text, ['n1', 'n3']), text).toBe('comparison');
    // a denied difference of several properties holds only when every one of them is the same
    expect(verdict(one, `These three do not differ in ${statusWords}.`, alike)).toBe('kept');
    for (const text of [`Crate Ash and Crate Cedar do not differ in ${statusWords} or weightKg.`, `Crate Ash and Crate Cedar do not differ in ${statusWords} and weightKg.`, 'Crate Ash and Crate Cedar do not differ in weightKg.']) expect(verdict(one, text, ['n1', 'n3']), text).toBe('comparison');
    expect(verdict(one, `Crate Ash and Crate Cedar do not differ in ${statusWords} or carrier.`, ['n1', 'n3'])).toBe('kept');
    // a comma phrase that limits the request, or goes on about it, is no further property
    for (const text of ['Crate Ash and Crate Birch differ in weightKg, in view.', 'Crate Ash and Crate Birch differ in weightKg, among those read.', 'Crate Ash and Crate Birch differ in weightKg, as the lines show.', 'Crate Ash and Crate Birch differ in weightKg, at 5 and 15.', 'Crate Ash and Crate Birch differ in weightKg, which is 5 and 15.', 'Crate Ash and Crate Birch differ in weightKg and carrier, in this sample.']) expect(verdict(one, text, ['n1', 'n2']), text).toBe('kept');
    expect(verdict(one, 'Crate Ash and Crate Cedar differ in weightKg and in the colour of the label.', ['n1', 'n3'])).toBe('comparison');
    // an item that names a property is tested, whatever word it opens with
    for (const text of ['Crate Ash and Crate Cedar differ in weightKg, as well as in carrier.', 'Crate Ash and Crate Cedar differ in weightKg, as well as carrier.', 'Crate Ash and Crate Cedar differ in weightKg, with carrier too.', 'Crate Ash and Crate Cedar differ in weightKg, for carrier and weightKg.']) expect(verdict(one, text, ['n1', 'n3']), text).toBe('comparison');
    expect(verdict(one, `Crate Ash and Crate Birch differ in weightKg, as well as in carrier.`, ['n1', 'n2'])).toBe('kept');
    // a list longer than any written to be read is not verified
    expect(verdict(one, `Crate Ash and Crate Cedar differ in ${'weightKg, '.repeat(30)}weightKg.`, ['n1', 'n3'])).toBe('comparison');
    // all different is still what "different" says
    expect(verdict(one, 'These four have different carriers.', all)).toBe('comparison');
  });
});

describe('what the model is told of a removed comparison', () => {
  it('names a request of difference, sameness or sharing and how to back it, with no value', () => {
    const note = removalNoteOf([{ text: 'They share it.', reason: 'comparison' }]);
    expect(note).toContain('differ, are the same or share something');
    expect(note).toContain('cite every element compared');
    expect(note).toContain('"in view" or "among those read"');
    expect(note).not.toMatch(/\d/u);
  });
});
