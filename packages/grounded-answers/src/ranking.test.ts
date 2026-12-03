import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RankedProperty } from './index.ts';
import { removalNoteOf } from './removal-note.ts';
import { decimalKey, temporalKey } from './ordered.ts';

describe('the exact reader of numbers', () => {
  it.each([
    [35, '35'],
    ['0.40', '0.4'],
    ['+0042.250', '42.25'],
    ['-0', '0'],
    ['2e4', '20000'],
    ['3.5E-4', '0.00035'],
    ['9007199254740995', '9007199254740995'],
    [0.0000003, '0.0000003'],
    ['.25', '0.25'],
  ])('reads %s as %s', (input, expected) => {
    expect(decimalKey(input)).toBe(expected);
  });

  it.each([['xyz'], [''], ['4.5.6'], [Number.NaN], [Number.POSITIVE_INFINITY], ['2e999'], [null], ['.']])('refuses %s', (input) => {
    expect(decimalKey(input)).toBeUndefined();
  });
});

describe('the temporal reader holds to the contract and to the class', () => {
  it.each([
    ['dateTime', '2031-04-10T18:41:00Z', '1933612860000000000'],
    ['dateTime', '2031-04-10T18:41:00.987654321+03:30', '1933600260987654321'],
    ['dateTime', '2031-04-10T15:11:00-00:00', '1933600260000000000'],
    ['localDateTime', '2031-04-10T18:41:00', '2031-04-10T18:41:00.000000000'],
    ['localDateTime', '2031-04-10T18:41:00.25', '2031-04-10T18:41:00.250000000'],
    ['date', '2031-04-10', '2031-04-10T00:00:00.000000000'],
  ] as const)('reads the instant %s %s as the key %s', (dataClass, text, key) => {
    expect(temporalKey(dataClass, text)).toBe(key);
  });

  it.each([
    ['date', '2027-02-31'],
    ['date', '2027-02-29'],
    ['date', '2031-04-10T07:00:00'],
    ['localDateTime', '2031-04-10'],
    ['localDateTime', '2031-04-10T26:00:00'],
    ['localDateTime', '2031-04-10T07:00:00Z'],
    ['dateTime', '2031-04-10T07:00:00'],
    ['dateTime', '2031-14-10T07:00:00Z'],
    ['dateTime', '2031-04-10T07:00:00+26:00'],
  ])('refuses %s %s', (dataClass, text) => {
    expect(temporalKey(dataClass, text)).toBeUndefined();
  });

  it('keeps an instant apart from its spelling and a leap day', () => {
    expect(temporalKey('dateTime', '2031-04-10T14:00:00+02:00')).toBe(temporalKey('dateTime', '2031-04-10T12:00:00Z'));
    expect(temporalKey('dateTime', '2031-04-10T12:00:00.000000002Z')).not.toBe(temporalKey('dateTime', '2031-04-10T12:00:00Z'));
    expect(temporalKey('date', '2028-02-29')).toBe('2028-02-29T00:00:00.000000000');
  });

  it('does not depend on the time zone of the process', () => {
    const before = process.env['TZ'];
    process.env['TZ'] = 'Pacific/Kiritimati';
    const far = temporalKey('dateTime', '2031-03-30T02:15:00+01:00');
    process.env['TZ'] = 'America/Los_Angeles';
    const west = temporalKey('dateTime', '2031-03-30T02:15:00+01:00');
    if (before === undefined) delete process.env['TZ'];
    else process.env['TZ'] = before;
    expect(far).toBe(west);
  });
});

describe.each([
  { type: 'beacon', other: 'relay', key: 'signalStrength', time: 'sentAt', names: ['Orchid', 'Lantern', 'Compass'] },
  { type: 'voyage', other: 'harbor', key: 'loadedWeight', time: 'sailedOn', names: ['Pier North', 'Pier South', 'Pier East'] },
])('a ranking over $type elements, with the words of its own mapping', ({ type, other, key, time, names }) => {
  const [a = '', b = '', c = ''] = names;
  const build = (values: readonly (string | undefined)[], over: Partial<CheckedText> = {}): CheckedText => {
    const keys = values.map((_, index) => `n${index + 1}`);
    const lines = new Map<string, string>(keys.map((id, index) => [id, `${id} | "${type}" | title: "${names[index]}" | id: "${id}x" | ${key}: ${values[index] ?? ''}`]));
    lines.set('n9', `n9 | "${other}" | title: "Keeper Q" | id: "n9x" | ${key}: 83`);
    lines.set('s1', 's1: read of scan: 40 matches shown · lower bound');
    const ranked = new Map<string, readonly RankedProperty[]>(keys.map((id, index) => [id, [{ key, dataClass: 'number', ...(values[index] === undefined ? {} : { value: values[index] ?? '' }) }]]));
    return {
      text: [...lines.values()].join('\n'),
      keys: new Map([...lines.keys()].map((id) => [id, true])),
      lines,
      inexactCounts: [],
      unknownCountKeys: new Set(),
      elementTypes: new Map<string, string>([...keys.map((id) => [id, `entity ${type}`] as const), ['n9', `entity ${other}`]]),
      elementNames: new Map<string, readonly string[]>([...keys.map((id, index) => [id, [names[index] ?? '', `${id}x`]] as const), ['n9', ['Keeper Q', 'n9x']]]),
      propertyKeys: new Map(keys.map((id) => [id, [key]])),
      readKeys: new Set(['s1']),
      readElements: new Map([['s1', keys]]),
      rankedValues: ranked,
      ...over,
    };
  };
  const verdict = (text: string, cites: string[], over: CheckedText): 'kept' | string => {
    const judged = judgeSentences([{ text, cites }], over);
    return judged.kept.length === 1 ? 'kept' : (judged.rejected[0]?.reason ?? 'none');
  };
  const all = ['n1', 'n2', 'n3'];

  it('keeps the largest and the smallest when every element is cited with a value, whether the element or the figure or both are said', () => {
    const held = build(['46', '5', '31.5']);
    expect(verdict(`${a} has the largest ${key}, 46.`, all, held)).toBe('kept');
    expect(verdict(`${b} has the smallest ${key}, 5.`, all, held)).toBe('kept');
    expect(verdict(`The largest ${key} is 46.`, all, held)).toBe('kept');
    expect(verdict(`${c} has the lowest ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the highest ${key}.`, all, held)).toBe('kept');
  });

  it('removes the sentence for the wrong element, the wrong figure, a tie, and an uncited, missing or masked value', () => {
    const held = build(['46', '5', '31.5']);
    expect(verdict(`${b} has the largest ${key}, 5.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 31.5.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46.`, ['n1', 'n2'], held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46.`, all, build(['46', '46.0', '31']))).toBe('comparison');
    expect(verdict(`The largest ${key} is 46.`, all, build(['46', '46.00', '31']))).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46.`, all, build(['46', undefined, '31']))).toBe('comparison');
  });

  it('compares decimals exactly, never through a rounding', () => {
    const big = build(['9007199254740995', '9007199254740994', '1']);
    expect(verdict(`${a} has the largest ${key}, 9007199254740995.`, all, big)).toBe('kept');
    expect(verdict(`${b} has the largest ${key}, 9007199254740994.`, all, big)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 9,007,199,254,740,995.`, all, big)).toBe('kept');
    const small = build(['-0.75', '-0.125', '-4']);
    expect(verdict(`${b} has the largest ${key}, -0.125.`, all, small)).toBe('kept');
    expect(verdict(`${c} has the smallest ${key}, -4.`, all, small)).toBe('kept');
  });

  it('binds the figure of the property, not the figures that happen to match a value', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`Among 3 ${type}s, ${a} has the largest ${key}, 46.`, all, held)).toBe('kept');
  });

  it('classifies a ranking before it looks for a property: no property, a computed count and a negation are removed, a quantifier is not a ranking', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} is the largest.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the most ${other}s.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the fewest ${other}s.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the least ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`${b} has the least ${key}, 5.`, all, held)).toBe('kept');
    expect(verdict(`${a} does not have the largest ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key} and the smallest ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`Most of the elements are listed.`, all, held)).toBe('kept');
    expect(verdict(`${a} is listed with at least one ${key}.`, all, held)).toBe('kept');
    expect(verdict(`The elements do not show which ${type} has the largest ${key}.`, ['n9', 's1'], held)).toBe('kept');
  });

  it('does not take a property whose key begins with a ranking word for a ranking, nor a quantity', () => {
    const held = build(['46', '5', '31']);
    const rename = (name: string): CheckedText => {
      const lines = new Map([...held.lines].map(([id, line]) => [id, line.replace(`${key}:`, `${name}:`)]));
      return { ...held, lines, text: [...lines.values()].join('\n'), rankedValues: new Map(all.map((id) => [id, [{ key: name, dataClass: 'number', value: held.rankedValues?.get(id)?.[0]?.value ?? '' }]])) };
    };
    expect(verdict(`${a} has a minimum level of 46.`, all, rename('minimumLevel'))).toBe('kept');
    expect(verdict(`${a} has a highest_gain of 46.`, all, rename('highest_gain'))).toBe('kept');
    expect(verdict(`${a} has a maximum of 46 ${key}.`, all, held)).toBe('kept');
    expect(verdict(`${a} has the smallest minimum level, 46.`, all, rename('minimumLevel'))).toBe('comparison');
  });

  it('takes a ranking word joined to another by a hyphen for a ranking, and a name that holds one for none', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${b} is the highest-value ${type}, 5.`, all, held)).toBe('comparison');
    expect(verdict(`${a} is the largest-ever ${type}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} is the most-recent ${type}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} is a non-maximum ${type}.`, all, held)).toBe('kept');
  });

  it('removes a ranking over more than was read, and keeps one over those shown that cites them all with the line of a bounded read', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the largest ${key}, 46, in total.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key} of those shown, 46.`, [...all, 's1'], held)).toBe('kept');
    expect(verdict(`${a} has the largest ${key} of those shown, 46.`, ['n1', 's1'], held)).toBe('comparison');
  });

  it('takes the property by whole words in order, an exact key first, and a prefix only when no other key starts with it', () => {
    const wide = build(['46', '5', '31']);
    const [firstWord = ''] = (key.match(/\p{Ll}+/gu) ?? []);
    const two = new Map(wide.rankedValues);
    for (const id of all) two.set(id, [...(two.get(id) ?? []), { key: `${key}Other`, dataClass: 'number', value: '1' }]);
    const crowded = { ...wide, rankedValues: two };
    expect(verdict(`${a} has the largest ${key}, 46.`, all, crowded)).toBe('kept');
    expect(verdict(`${a} has the largest ${firstWord}, 46.`, all, crowded)).toBe('comparison');
    expect(verdict(`${a} has the largest ${firstWord}, 46.`, all, wide)).toBe('kept');
  });

  it('refuses a ranking when two cited types carry the property, unless the named element decides the type', () => {
    const held = build(['46', '5', '31']);
    const shared = new Map(held.rankedValues);
    shared.set('n9', [{ key, dataClass: 'number', value: '83' }]);
    const both = { ...held, rankedValues: shared };
    expect(verdict(`The largest ${key} is 83.`, [...all, 'n9'], both)).toBe('comparison');
    expect(verdict(`Keeper Q has the largest ${key}, 83.`, [...all, 'n9'], both)).toBe('kept');
  });

  it('does not rank a property of a class that has no order, and does not rank latest over a number', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the latest ${key}, 46.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the earliest ${key}.`, all, held)).toBe('comparison');
  });

  it('verifies one ranking request in a sentence: a compound ranking, or a second property, is removed', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the largest ${key}, 46, and the highest ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46, and the smallest ${key}.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, and ${b} has the smallest ${key}.`, all, held)).toBe('comparison');
  });

  it('reads the figure it requests whole: the first literal after the property, quoted or not, with an exponent, and refuses a malformed one', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the largest ${key}, "5".`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, with the value reported here being 5.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, with the value reported here being 46.`, all, held)).toBe('kept');
    expect(verdict(`${a} has the largest ${key}, 1.2.3.`, all, held)).toBe('number');
  });

  it('removes a ranking over the whole source, the database or the data, and keeps one of those shown', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the largest ${key}, 46, in the entire database.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46, across the whole source.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46, anywhere.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the largest ${key} of those shown, 46.`, all, held)).toBe('kept');
  });

  it('judges a statement that the elements do not show by its own clause: an unrelated property does not turn it into a ranking, a positive ranking beside it is still checked', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`The elements do not show which ${type} has the largest rating.`, ['n1', 's1'], held)).toBe('kept');
    expect(verdict(`The elements do not show which ${type} has the largest ${key}.`, ['n9', 's1'], held)).toBe('kept');
    expect(verdict(`The elements do not show who wrote it, and ${b} has the largest ${key}, 5.`, [...all, 's1'], held)).toBe('comparison');
  });

  it('writes at least with any white space, and refuses a negation only before the ranking word', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} is listed with at  least one ${key}.`, all, held)).toBe('kept');
    expect(verdict(`${a} has the largest ${key}, 46, which is not in doubt.`, all, held)).toBe('kept');
    expect(verdict(`${a} is not the one with the largest ${key}.`, all, held)).toBe('comparison');
  });

  it('counts every property of the cited elements when it names one by a prefix, those with no value and those that cannot be ranked too', () => {
    const wide = build(['46', '5', '31']);
    const [firstWord = ''] = (key.match(/\p{Ll}+/gu) ?? []);
    const ranked = new Map(wide.rankedValues);
    for (const id of all) ranked.set(id, [...(ranked.get(id) ?? []), { key: `${key}Note`, dataClass: 'text' }]);
    expect(verdict(`${a} has the largest ${firstWord}, 46.`, all, { ...wide, rankedValues: ranked })).toBe('comparison');
    expect(verdict(`${a} has the largest ${key}, 46.`, all, { ...wide, rankedValues: ranked })).toBe('kept');
  });

  it('names a property by whole words in order whatever is between the words: digits, hyphens and keys of many words', () => {
    const held = build(['46', '5', '31']);
    const rename = (name: string): CheckedText => {
      const lines = new Map([...held.lines].map(([id, line]) => [id, line.replace(`${key}:`, `${name}:`)]));
      return { ...held, lines, text: [...lines.values()].join('\n'), rankedValues: new Map(all.map((id) => [id, [{ key: name, dataClass: 'number', value: held.rankedValues?.get(id)?.[0]?.value ?? '' }]])) };
    };
    expect(verdict(`${a} has the largest tier5, 46.`, all, rename('tier5'))).toBe('kept');
    expect(verdict(`${a} has the largest tier 5, 46.`, all, rename('tier5'))).toBe('kept');
    expect(verdict(`${a} has the largest weekly-logged-peak reading, 46.`, all, rename('weeklyLoggedPeakReading'))).toBe('kept');
    expect(verdict(`${a} has the largest weekly logged peak reading, 46.`, all, rename('weekly_logged_peak_reading'))).toBe('kept');
    expect(verdict(`${a} has the largest logged weekly, 46.`, all, rename('weeklyLogged'))).toBe('comparison');
  });

  it('removes a ranking of a computed figure after any ranking word, also when the number it requests is on a cited line', () => {
    const held = build(['46', '5', '31']);
    for (const word of ['largest', 'biggest', 'greatest', 'highest', 'maximum', 'smallest', 'lowest', 'minimum', 'fewest', 'least']) {
      expect(verdict(`${a} has the ${word} total of 46.`, all, held), word).toBe('comparison');
      expect(verdict(`${a} has the ${word} number of ${other}s, 31.`, all, held), word).toBe('comparison');
    }
    expect(verdict(`${a} has the most ${other}s, 31.`, all, held)).toBe('comparison');
    expect(verdict(`${a} has the greatest share, 46 percent.`, all, held)).toBe('comparison');
  });

  it('puts a ranking that also holds a number no cited line holds under the reason number, and one that states an unknown count under count', () => {
    const held = build(['46', '5', '31']);
    expect(verdict(`${a} has the largest ${key}, 46, of 64 ${type}s.`, all, held)).toBe('number');
    const unknown = { ...held, unknownCountKeys: new Set(['s1']) };
    expect(verdict(`${a} has the largest ${key}, 46, of 3 ${type}s.`, [...all, 's1'], unknown)).toBe('count');
  });

  describe('over times', () => {
    const times = (literals: readonly string[], dataClass: 'dateTime' | 'date' | 'localDateTime'): CheckedText => {
      const held = build(['1', '5', '3']);
      const ranked = new Map(held.rankedValues);
      const lines = new Map(held.lines);
      ['n1', 'n2', 'n3'].forEach((id, index) => {
        ranked.set(id, [{ key: time, dataClass, value: temporalKey(dataClass, literals[index] ?? '') ?? '' }]);
        lines.set(id, `${id} | "${type}" | title: "${names[index]}" | id: "${id}x" | ${time}: "${literals[index]}"`);
      });
      return { ...held, rankedValues: ranked, lines, text: [...lines.values()].join('\n') };
    };
    it('orders an instant, a local time and a day by their own meaning, and ties two spellings of one instant', () => {
      const instants = times(['2031-04-10T16:20:00+02:00', '2031-04-10T11:45:00Z', '2031-04-10T14:20:00.000000001Z'], 'dateTime');
      expect(verdict(`${a} has the earliest ${time}.`, all, instants)).toBe('comparison');
      expect(verdict(`${b} has the earliest ${time}, 2031-04-10T11:45:00Z.`, all, instants)).toBe('kept');
      expect(verdict(`${c} has the latest ${time}, 2031-04-10T14:20:00.000000001Z.`, all, instants)).toBe('kept');
      const days = times(['2031-04-10', '2029-11-02', '2033-07-31'], 'date');
      expect(verdict(`${c} has the latest ${time}, 2033-07-31.`, all, days)).toBe('kept');
      expect(verdict(`${b} has the earliest ${time}, 2029-11-02.`, all, days)).toBe('kept');
      expect(verdict(`${b} has the earliest ${time}, 2029-11-31.`, all, days)).toBe('comparison');
      const local = times(['2031-04-10T14:20:00', '2031-04-10T14:19:59.9', '2031-04-11T03:05:00'], 'localDateTime');
      expect(verdict(`${b} has the earliest ${time}, 2031-04-10T14:19:59.9.`, all, local)).toBe('kept');
    });

    it('ranks the extreme of instants by value alone, and ties two spellings of one instant even when no element is named', () => {
      const instants = times(['2031-04-10T16:20:00+02:00', '2031-04-10T11:45:00Z', '2031-04-10T14:20:00.000000001Z'], 'dateTime');
      expect(verdict(`The earliest ${time} is 2031-04-10T11:45:00Z.`, all, instants)).toBe('kept');
      expect(verdict(`The latest ${time} is 2031-04-10T14:20:00.000000001Z.`, all, instants)).toBe('kept');
      const tied = times(['2031-04-10T16:20:00+02:00', '2031-04-10T14:20:00Z', '2031-04-10T14:20:00.000000001Z'], 'dateTime');
      expect(verdict(`The earliest ${time} is 2031-04-10T14:20:00Z.`, all, tied)).toBe('comparison');
      expect(verdict(`The earliest ${time} is 2031-04-10T14:20:00.`, all, instants)).toBe('comparison');
    });

    it('reads a requested instant written with a zone in brackets whole', () => {
      const zone = times(['2031-04-10T14:20:00Z[UTC]', '2031-04-09T14:20:00Z[UTC]', '2031-04-08T14:20:00Z[UTC]'], 'dateTime');
      expect(verdict(`The latest ${time} is 2031-04-10T14:20:00Z[UTC].`, all, zone)).toBe('kept');
      expect(verdict(`The latest ${time} is 2031-04-09T14:20:00Z[UTC].`, all, zone)).toBe('comparison');
    });

    it('verifies a range between a least and a greatest value, given as parts of the instants of the lines, and removes a wrong one', () => {
      const instants = times(['2031-04-09T18:41:00Z', '2031-04-09T19:55:00Z', '2031-04-09T21:26:00Z'], 'dateTime');
      const said = (range: string, date = 'on "2031-04-09", '): string => `The listed ${type}s carry ${time} ${date}${range}.`;
      expect(verdict(said('between "18:41:00Z" and "21:26:00Z"'), all, instants)).toBe('kept');
      expect(verdict(said('from 18:41:00Z to 21:26:00Z'), all, instants)).toBe('kept');
      expect(verdict(said('between "18:41" and "21:26"'), all, instants)).toBe('kept');
      expect(verdict(said('between 2031-04-09T18:41:00Z and 2031-04-09T21:26:00Z', ''), all, instants)).toBe('kept');
      expect(verdict(said('between "18:42:00Z" and "21:26:00Z"'), all, instants)).toBe('number');
      expect(verdict(said('between "18:41:00Z" and "21:25:00Z"'), all, instants)).toBe('number');
      expect(verdict(said('between "21:26:00Z" and "18:41:00Z"'), all, instants)).toBe('comparison');
      expect(verdict(said('between "18:41:00Z" and "21:26:00Z"', 'on "2031-04-10", '), all, instants)).toBe('number');
      expect(verdict(said('between "18:41:00Z" and "21:26:00Z"'), ['n1', 'n3'], instants)).toBe('comparison');
      // no property of the set is named: the figures are judged as before, as parts of the instants the lines hold
      expect(verdict(`The listed ${type}s carry times between "18:41:00Z" and "21:26:00Z".`, all, instants)).toBe('kept');
    });

    it('removes a range of times of day over instants of different dates, and judges figures that name no property of the set as before', () => {
      const days = times(['2031-04-09T18:41:00Z', '2031-04-10T02:15:00Z', '2031-04-10T21:26:00Z'], 'dateTime');
      expect(verdict(`The listed ${type}s carry ${time} between "18:41:00Z" and "21:26:00Z".`, all, days)).toBe('comparison');
      expect(verdict(`The listed ${type}s carry ${time} between 2031-04-09T18:41:00Z and 2031-04-10T21:26:00Z.`, all, days)).toBe('kept');
      // ordinary sentences with two figures that name no property are no range over the set
      const held = build(['46', '5', '31']);
      const lines = new Map(held.lines).set('n1', held.lines.get('n1')?.concat('; startYear: 2014; endYear: 2017; floorLow: 120; capHigh: 6400') ?? '');
      const ranked = new Map(held.rankedValues).set('n1', [...(held.rankedValues?.get('n1') ?? []), { key: 'startYear', dataClass: 'number', value: '2014' }, { key: 'endYear', dataClass: 'number', value: '2017' }, { key: 'floorLow', dataClass: 'number', value: '120' }, { key: 'capHigh', dataClass: 'number', value: '6400' }]);
      const extended = { ...held, lines, text: [...lines.values()].join('\n'), rankedValues: ranked };
      expect(verdict(`${a} was active from 2014 to 2017.`, ['n1'], extended)).toBe('kept');
      expect(verdict(`${a} covers levels between 120 and 6400.`, ['n1'], extended)).toBe('kept');
      expect(verdict(`${a} was active from 2014 to 2020.`, ['n1'], extended)).toBe('number');
    });

    it('holds a time or a date written in any sentence as an exact part of an instant of a cited line: the sentence of the run, over 25 elements, with no property named', () => {
      const literals = Array.from({ length: 25 }, (_, index) => `2031-04-10T20:${String(55 + (index % 5)).padStart(2, '0')}:00Z`);
      const keysOf = literals.map((_, index) => `n${index + 1}`);
      const lines = new Map(keysOf.map((id, index) => [id, `${id} | "${type}" | title: "Entry ${index + 1}" | id: "${id}x" | ${time}: "${literals[index]}"`]));
      const crowd: CheckedText = { ...build(['1']), lines, text: [...lines.values()].join('\n'), keys: new Map(keysOf.map((id) => [id, true])), elementTypes: new Map(keysOf.map((id) => [id, `entity ${type}`])), propertyKeys: new Map(keysOf.map((id) => [id, [time]])), elementNames: new Map(keysOf.map((id, index) => [id, [`Entry ${index + 1}`, `${id}x`]])), rankedValues: new Map(keysOf.map((id, index) => [id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', literals[index] ?? '') ?? '' }]])), readKeys: new Set(), readElements: new Map() };
      const said = (text: string, cites: string[] = keysOf) => judgeSentences([{ text, cites }], crowd).rejected.map((entry) => entry.reason);
      expect(said(`All 25 ${type}s are finished, time-stamped between 20:55 and 20:59 on 2031-04-10.`)).toEqual([]);
      expect(said(`All 25 ${type}s are finished, time-stamped between 20:55:00Z and 20:59:00Z on 2031-04-10.`)).toEqual([]);
      expect(said(`All 25 ${type}s are finished, time-stamped between 20:54 and 20:59 on 2031-04-10.`)).toEqual(['number']);
      expect(said(`All 25 ${type}s are finished, time-stamped between 20:55 and 20:59 on 2031-04-11.`)).toEqual(['number']);
      expect(said(`All 25 ${type}s are finished, time-stamped between 20:55 and 20:59 on 2031-04-10.`, keysOf.slice(0, 24))).not.toEqual([]);
      // the property is not named as its key (time-stamped): the ends of a range of times are those of the one time property the cited elements carry, the least and the greatest
      const early = literals.map((_, index) => `2031-04-10T20:${String(50 + (index % 10)).padStart(2, '0')}:00Z`);
      const spread: CheckedText = { ...crowd, lines: new Map(keysOf.map((id, index) => [id, `${id} | "${type}" | title: "Entry ${index + 1}" | id: "${id}x" | ${time}: "${early[index]}"`])), rankedValues: new Map(keysOf.map((id, index) => [id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', early[index] ?? '') ?? '' }]])) };
      const spreadText = { ...spread, text: [...spread.lines.values()].join('\n') };
      const spreadSaid = (text: string) => judgeSentences([{ text, cites: keysOf }], spreadText).rejected.map((entry) => entry.reason);
      expect(spreadSaid(`All 25 ${type}s are finished, time-stamped between 20:55 and 20:59 on 2031-04-10.`)).toEqual(['comparison']);
      expect(spreadSaid(`All 25 ${type}s are finished, time-stamped between 20:50 and 20:59 on 2031-04-10.`)).toEqual([]);
    });

    it('tries each time property of the cited elements when none is named: a context element with a time property of its own does not remove a right range, two candidates keep the one that fits, and a set cited in part verifies nothing', () => {
      const base = times(['2031-04-01', '2031-04-05', '2031-04-10'], 'date');
      // a context element of another type, cited beside the set, with a day property of its own
      const ctxLines = new Map(base.lines).set('n9', `n9 | "${other}" | title: "Keeper Q" | id: "n9x" | foundedOn: "1971-08-14"`);
      const ctxRanked = new Map(base.rankedValues).set('n9', [{ key: 'foundedOn', dataClass: 'date', value: temporalKey('date', '1971-08-14') ?? '' }]);
      const withContext: CheckedText = { ...base, lines: ctxLines, text: [...ctxLines.values()].join('\n'), rankedValues: ctxRanked };
      const cites = [...all, 'n9'];
      expect(verdict(`The ${type}s were logged between 2031-04-01 and 2031-04-10.`, cites, withContext)).toBe('kept');
      expect(verdict(`The ${type}s were logged between 2031-04-01 and 2031-04-09.`, cites, withContext)).not.toBe('kept');
      // two time properties on the set: only one fits the ends
      const instants = ['2031-04-09T18:41:00Z', '2031-04-09T19:55:00Z', '2031-04-09T21:26:00Z'];
      const closed = ['2031-04-09T05:10:00Z', '2031-04-09T06:25:00Z', '2031-04-09T07:40:00Z'];
      const twoLines = new Map(all.map((id, index) => [id, `${id} | "${type}" | title: "${names[index]}" | id: "${id}x" | ${time}: "${instants[index]}"; endedAt: "${closed[index]}"`]));
      const two: CheckedText = { ...times(instants, 'dateTime'), lines: twoLines, text: [...twoLines.values()].join('\n'), rankedValues: new Map(all.map((id, index) => [id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', instants[index] ?? '') ?? '' }, { key: 'endedAt', dataClass: 'dateTime', value: temporalKey('dateTime', closed[index] ?? '') ?? '' }]])) };
      expect(verdict(`The ${type}s were finished between 05:10 and 07:40 on 2031-04-09.`, all, two)).toBe('kept');
      expect(verdict(`The ${type}s were finished between 18:41 and 21:26 on 2031-04-09.`, all, two)).toBe('kept');
      expect(verdict(`The ${type}s were finished between 05:10 and 21:26 on 2031-04-09.`, all, two)).toBe('comparison');
      // a candidate of a set that is cited in part cannot verify the range, so the partly cited set is not kept by it
      expect(verdict(`The ${type}s were finished between 18:41 and 21:26 on 2031-04-09.`, ['n1', 'n3'], two)).toBe('comparison');
    });

    it('chooses the (type, property) candidate that the sentence is about: a context element of another type with the same key is no part of the set, and a type named with its noun is the only candidate', () => {
      const instants = ['2031-04-10T20:50:00Z', '2031-04-10T20:55:00Z', '2031-04-10T20:59:00Z'];
      const base = times(instants, 'dateTime');
      // a context element of another type that carries the same key
      const withOne = (extra: readonly [string, string][]): CheckedText => {
        const lines = new Map(base.lines);
        const ranked = new Map(base.rankedValues);
        const types = new Map(base.elementTypes);
        for (const [id, instant] of extra) {
          lines.set(id, `${id} | "${other}" | title: "Keeper ${id}" | id: "${id}x" | ${time}: "${instant}"`);
          ranked.set(id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', instant) ?? '' }]);
          types.set(id, `entity ${other}`);
        }
        return { ...base, lines, keys: new Map([...base.keys, ...extra.map(([id]) => [id, true] as const)]), text: [...lines.values()].join('\n'), rankedValues: ranked, elementTypes: types, elementNames: new Map([...(base.elementNames ?? []), ...extra.map(([id]) => [id, [`Keeper ${id}`, `${id}x`]] as const)]) };
      };
      const one = withOne([['n9', '2031-04-10T05:10:00Z']]);
      const cites = [...all, 'n9'];
      expect(verdict(`The ${type}s were recorded between 20:50 and 20:59 on 2031-04-10.`, cites, one)).toBe('kept');
      expect(verdict(`The ${type}s were recorded between 20:50 and 20:58 on 2031-04-10.`, cites, one)).not.toBe('kept');
      expect(verdict(`The ${type}s were recorded between 20:50 and 20:59 on 2031-04-10.`, all, one)).toBe('kept');
      // the context type is a whole set cited with values whose ends fit the sentence, and the sentence names the other type: it cannot be chosen
      const fits = withOne([['n8', '2031-04-10T05:10:00Z'], ['n9', '2031-04-10T07:40:00Z']]);
      expect(verdict(`The ${type}s were recorded between 05:10 and 07:40 on 2031-04-10.`, [...all, 'n8', 'n9'], fits)).not.toBe('kept');
      expect(verdict(`Every ${other} was recorded between 05:10 and 07:40 on 2031-04-10.`, [...all, 'n8', 'n9'], fits)).toBe('kept');
      // no type named: both are whole sets, only the context type fits, so the sentence is not verified
      expect(verdict(`These were recorded between 05:10 and 07:40 on 2031-04-10.`, [...all, 'n8', 'n9'], fits)).not.toBe('kept');
    });

    it('keeps only the named keys that fit the ends, checks figure ranges of a named plural type like time ranges, and removes a sentence that names more than one type', () => {
      const instants = ['2031-04-10T20:50:00Z', '2031-04-10T20:55:00Z', '2031-04-10T20:59:00Z'];
      const base = times(instants, 'dateTime');
      // the set holds a figure and a time; the sentence names both keys but the ends are times
      const both = new Map(base.rankedValues);
      const lines = new Map(base.lines);
      all.forEach((id, index) => {
        both.set(id, [...(both.get(id) ?? []), { key, dataClass: 'number', value: '5' }]);
        lines.set(id, `${lines.get(id) ?? ''}; ${key}: 5`);
      });
      const withFigure: CheckedText = { ...base, lines, text: [...lines.values()].join('\n'), rankedValues: both };
      expect(verdict(`The ${type}s, with ${key} 5, carry ${time} between "20:50" and "20:59".`, all, withFigure)).toBe('kept');
      expect(verdict(`The ${type}s, with ${key} 5, carry ${time} between "20:50" and "20:58".`, all, withFigure)).not.toBe('kept');
      // a figure range over a named plural type is the least and the greatest of its figures
      const readings = build(['60', '140', '720']);
      expect(verdict(`The ${type}s range between 60 and 720.`, all, readings)).toBe('kept');
      expect(verdict(`The ${type}s range between 140 and 720.`, all, readings)).toBe('comparison');
      expect(verdict(`${b} was active from 140 to 720.`, ['n2', 'n3'], readings)).toBe('kept');
      // two types named: not verified, whichever would hold
      const context = new Map(base.lines);
      const types = new Map(base.elementTypes);
      const ranked = new Map(base.rankedValues);
      for (const [id, instant] of [['n8', '2031-04-10T11:45:00Z'], ['n9', '2031-04-10T14:20:00Z']] as const) {
        context.set(id, `${id} | "${other}" | title: "Keeper ${id}" | id: "${id}x" | ${time}: "${instant}"`);
        types.set(id, `entity ${other}`);
        ranked.set(id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', instant) ?? '' }]);
      }
      const crowd: CheckedText = { ...base, lines: context, keys: new Map([...base.keys, ['n8', true], ['n9', true]]), text: [...context.values()].join('\n'), elementTypes: types, rankedValues: ranked, elementNames: new Map([...(base.elementNames ?? []), ['n8', ['Keeper n8', 'n8x']], ['n9', ['Keeper n9', 'n9x']]]) };
      const every = [...all, 'n8', 'n9'];
      expect(verdict(`The ${type}s reported by a ${other} were recorded between 11:45 and 14:20 on 2031-04-10.`, every, crowd)).toBe('comparison');
      expect(verdict(`The ${type}s reported by a ${other} were recorded between 20:50 and 20:59 on 2031-04-10.`, every, crowd)).toBe('comparison');
      // no type named, two fully cited types: held only when both verify it
      expect(verdict(`These were recorded between 20:50 and 20:59 on 2031-04-10.`, every, crowd)).not.toBe('kept');
      expect(verdict(`These were recorded between 11:45 and 20:59 on 2031-04-10.`, every, crowd)).not.toBe('kept');
      // both directions: a second type that holds the same range too is verified with the first; a type cited in part is context and does not decide
      const alike = new Map(ranked);
      for (const [id, instant] of [['n8', '2031-04-10T20:50:00Z'], ['n9', '2031-04-10T20:59:00Z']] as const) {
        context.set(id, `${id} | "${other}" | title: "Keeper ${id}" | id: "${id}x" | ${time}: "${instant}"`);
        alike.set(id, [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', instant) ?? '' }]);
      }
      const matching: CheckedText = { ...crowd, lines: context, text: [...context.values()].join('\n'), rankedValues: alike };
      expect(verdict(`These were recorded between 20:50 and 20:59 on 2031-04-10.`, every, matching)).toBe('kept');
      expect(verdict(`These were recorded between 20:50 and 20:59 on 2031-04-10.`, [...all, 'n8'], crowd)).toBe('kept');
      // a fully cited type needs one property that verifies, not every one: a second time property outside the window changes nothing
      const rich = new Map(context);
      const richRanked = new Map(alike);
      for (const id of all) {
        rich.set(id, `${rich.get(id) ?? ''}; ${time}Alt: "2031-04-10T14:20:00Z"`);
        richRanked.set(id, [...(richRanked.get(id) ?? []), { key: `${time}Alt`, dataClass: 'dateTime', value: temporalKey('dateTime', '2031-04-10T14:20:00Z') ?? '' }]);
      }
      const another: CheckedText = { ...matching, lines: rich, text: [...rich.values()].join('\n'), rankedValues: richRanked };
      expect(verdict(`These were recorded between 20:50 and 20:59 on 2031-04-10.`, every, another)).toBe('kept');
      expect(verdict(`These were recorded between 20:50 and 20:58 on 2031-04-10.`, every, another)).not.toBe('kept');
    });

    it('takes a time of day of an instant only as an exact part of it, never a rounding, and a part that is no part as a number to find', () => {
      const seconds = times(['2031-04-09T18:41:30Z', '2031-04-09T19:55:00Z', '2031-04-09T21:26:00Z'], 'dateTime');
      expect(verdict(`The listed ${type}s carry ${time} between "18:41:30Z" and "21:26:00Z".`, all, seconds)).toBe('kept');
      expect(verdict(`The listed ${type}s carry ${time} between "18:41" and "21:26:00Z".`, all, seconds)).toBe('number');
      expect(verdict(`The listed ${type}s carry ${time} between "18:42:00Z" and "21:26:00Z".`, all, seconds)).toBe('number');
    });

    it('verifies the range of a date, and of a number, and refuses a mixed class and a masked or missing value', () => {
      const days = times(['2031-04-01', '2031-04-05', '2031-04-09'], 'date');
      expect(verdict(`The listed ${type}s carry ${time} between 2031-04-01 and 2031-04-09.`, all, days)).toBe('kept');
      expect(verdict(`The listed ${type}s carry ${time} between 2031-04-02 and 2031-04-09.`, all, days)).toBe('number');
      const numbers = build(['46', '5', '31']);
      expect(verdict(`The listed ${type}s carry ${key} between 5 and 46.`, all, numbers)).toBe('kept');
      expect(verdict(`The listed ${type}s carry ${key} between 5 and 45.`, all, numbers)).toBe('number');
      expect(verdict(`The listed ${type}s carry ${key} between 8 and 46.`, all, numbers)).not.toBe('kept');
      expect(verdict(`The listed ${type}s carry ${key} between 5 and 46.`, all, build(['46', undefined, '31']))).not.toBe('kept');
      const instants = times(['2031-04-09T18:41:00Z', '2031-04-09T19:55:00Z', '2031-04-09T21:26:00Z'], 'dateTime');
      const mixed = new Map(instants.rankedValues);
      mixed.set('n3', [{ key: time, dataClass: 'date', value: temporalKey('date', '2031-04-09') ?? '' }]);
      expect(verdict(`The listed ${type}s carry ${time} between "18:41:00Z" and "21:26:00Z".`, all, { ...instants, rankedValues: mixed })).toBe('comparison');
    });

    it('does not rank mixed classes', () => {
      const base = times(['2031-04-10', '2029-11-02', '2033-07-31'], 'date');
      const ranked = new Map(base.rankedValues);
      ranked.set('n3', [{ key: time, dataClass: 'dateTime', value: temporalKey('dateTime', '2033-07-31T03:05:00Z') ?? '' }]);
      const mixed = { ...base, rankedValues: ranked };
      expect(verdict(`${b} has the earliest ${time}.`, all, mixed)).toBe('comparison');
    });
  });
});

describe('what the model is told of a removed ranking', () => {
  it('says that the ranking cannot be verified against the cited values, and holds no value and no corrected answer', () => {
    const note = removalNoteOf([{ text: 'T is the largest.', reason: 'comparison' }]);
    expect(note).toContain('Removed: "T is the largest." (it compares elements that the lines it cites do not all show, or ranks them (the largest, the smallest, the top, the latest, the earliest, the most or the fewest) in a way that cannot be verified against the cited values: a tie, a value that is missing, masked or of another kind, an element that was not cited, or a property that is not named once;');
    expect(note).not.toMatch(/\d/u);
  });
});
