import { describe, expect, it } from 'vitest';
import { judgeSentences, type CheckedText, type RemovalReason, type Sentence } from './index.ts';

const ELEMENT = 'n1: entity widget | title: "Widget A" | id: "w1" | seenAt: "2024-05-01T11:30:00Z"';
const MEANING = 'm1: entity type widget: "A widget is last seen at 2024-06-02T08:15:00Z and holds up to 12 crates."';

const base: CheckedText = {
  text: `${ELEMENT}\n${MEANING}`,
  keys: new Map<string, unknown>([['n1', 'entity'], ['m1', true]]),
  lines: new Map([['n1', ELEMENT], ['m1', MEANING]]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
  descriptionKeys: new Set(['m1']),
};

const reasonOf = (text: string, cites: readonly string[], checked: CheckedText = base): RemovalReason | 'kept' => {
  const sentence: Sentence = { text, cites };
  return judgeSentences([sentence], checked).rejected[0]?.reason ?? 'kept';
};

describe('a sentence with an exact time and a number no cited line supports', () => {
  const estimated: CheckedText = { ...base, inexactCounts: [{ phrase: 'about 11', value: '11' }] };

  it('is removed with the reason number when no count label is involved', () => {
    expect(reasonOf('Widget A was seen at 11:30:00 with 777 crates.', ['n1'])).toBe('number');
  });

  it('is removed with the reason count when the hour equals an unlabelled inexact count, because the reason follows the unblanked text', () => {
    expect(reasonOf('Widget A was seen at 11:30:00 with 777 crates.', ['n1'], estimated)).toBe('count');
  });

  it('keeps the sentence that states only the exact time, the unlabelled inexact count notwithstanding', () => {
    expect(reasonOf('Widget A was seen at 11:30:00.', ['n1'], estimated)).toBe('kept');
  });

  it('is removed with the reason count when the exact time is stated beside a number of an unknown count', () => {
    const unknown: CheckedText = { ...base, unknownCountKeys: new Set(['n1']) };
    expect(reasonOf('Widget A was seen at 11:30:00 with 777 crates.', ['n1'], unknown)).toBe('count');
  });
});

describe('a mixed citation of an element and a description takes exact temporal parts from the description', () => {
  it('keeps an exact part of an instant that only the description holds', () => {
    expect(reasonOf('Widget A is a widget, last seen at 08:15:00 on 2024-06-02.', ['n1', 'm1'])).toBe('kept');
    expect(reasonOf('Widget A is a widget, last seen at 2024-06-02T08:15:00Z.', ['n1', 'm1'])).toBe('kept');
  });

  it('removes the same part when the description is not cited', () => {
    expect(reasonOf('Widget A is a widget, last seen at 08:15:00 on 2024-06-02.', ['n1'])).toBe('number');
  });

  it('removes a part that no cited line holds, and a part that is not exact', () => {
    expect(reasonOf('Widget A is a widget, last seen at 08:16:00 on 2024-06-02.', ['n1', 'm1'])).toBe('number');
    expect(reasonOf('Widget A is a widget, last seen at 08:15:00 on 2024-06-03.', ['n1', 'm1'])).toBe('number');
  });

  it('still holds a plain number of the description to the element lines', () => {
    expect(reasonOf('Widget A holds up to 12 crates.', ['n1', 'm1'])).toBe('number');
    expect(reasonOf('A widget holds up to 12 crates.', ['m1'])).toBe('kept');
  });
});
