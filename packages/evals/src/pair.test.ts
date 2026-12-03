import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@neburyx-kit/contracts';
import { checkEvalPair, setHash, type EvalInputs, type EvalLabels } from './index.ts';

const inputs = (cases: EvalInputs['cases'], setId = 's'): EvalInputs => ({ formatVersion: 1, setId, cases });
const labels = (list: EvalLabels['labels'], setId = 's'): EvalLabels => ({ formatVersion: 1, setId, labels: list });
const value = (caseId: string, v: JsonValue) => ({ caseId, expect: { kind: 'value' as const, value: v } });
const codes = (a: EvalInputs, b: EvalLabels) => checkEvalPair(a, b).map((issue) => `${issue.code} ${issue.path}`);

describe('the pair of documents', () => {
  it('is accepted when the set ids match and every case has a label', () => {
    expect(codes(inputs([{ id: 'a', input: { q: 'x' } }]), labels([value('a', 'answer text')]))).toEqual([]);
  });

  it('is refused for different set ids', () => {
    expect(codes(inputs([], 'one'), labels([], 'two'))).toEqual(['set-mismatch setId']);
  });

  it('names a label without a case and a case without a label, once each', () => {
    expect(codes(inputs([{ id: 'a', input: {} }, { id: 'b', input: {} }]), labels([value('a', 1), value('zzz', 2)]))).toEqual(['label-without-case labels.1.caseId', 'case-without-label cases.1.id']);
    expect(checkEvalPair(inputs([{ id: 'a', input: {} }, { id: 'b', input: {} }]), labels([value('a', 1), value('zzz', 2)]))).toMatchObject([{ caseId: 'zzz' }, { caseId: 'b' }]);
  });
});

describe('a label inside an input', () => {
  it('does not take numbers for the text of a relevant list', () => {
    const result = checkEvalPair(inputs([{ id: 'a', input: { shown: [2, 3] } }]), labels([{ caseId: 'a', expect: { kind: 'ranking', k: 2, relevant: ['2', '3'] } }]));
    expect(result).toEqual([]);
  });

  const pair = (input: Record<string, JsonValue>, label: ReturnType<typeof value> | EvalLabels['labels'][number]) => codes(inputs([{ id: 'a', input }]), labels([label]));

  it('is found as a reserved key at any depth, in any case, and through arrays', () => {
    expect(pair({ a: { Expected: 1 } }, value('a', 7))).toEqual(['label-in-input cases.0.input.a.Expected']);
    expect(pair({ list: [{ x: 1 }, { gold: 2 }] }, value('a', 7))).toEqual(['label-in-input cases.0.input.list.1.gold']);
    for (const word of ['label', 'labels', 'expect', 'expected', 'expectation', 'gold', 'truth', 'answer', 'relevant', 'solution']) {
      expect(pair({ [word.toUpperCase()]: 1 }, value('a', 7))).toHaveLength(1);
    }
  });

  it('is found as a subtree equal to the value of its own label, with keys in any order', () => {
    expect(pair({ note: { b: 2, a: [1, 2] } }, value('a', { a: [1, 2], b: 2 }))).toEqual(['label-in-input cases.0.input.note']);
    expect(pair({ note: [1, 2] }, value('a', [1, 2]))).toEqual(['label-in-input cases.0.input.note']);
    expect(pair({ note: 'the long text' }, value('a', 'the long text'))).toEqual(['label-in-input cases.0.input.note']);
  });

  it('is found as the relevant list of a ranking, in any order', () => {
    expect(pair({ shown: ['n-3', 'n-2'] }, { caseId: 'a', expect: { kind: 'ranking', k: 3, relevant: ['n-2', 'n-3'] } })).toEqual(['label-in-input cases.0.input.shown']);
  });

  it('is not found for a reserved word as a key of the labels document itself, a label inside a longer text, or a short expected value', () => {
    expect(pair({ q: 'contains the long text and more' }, value('a', 'the long text'))).toEqual([]);
    expect(pair({ limit: 3, flag: true, short: 'abc' }, value('a', 3))).toEqual([]);
    expect(pair({ short: 'abc' }, value('a', 'abc'))).toEqual([]);
    expect(pair({ empty: {} }, value('a', {}))).toEqual([]);
    expect(pair({ shown: [] }, { caseId: 'a', expect: { kind: 'ranking', k: 3, relevant: [] } })).toEqual([]);
    expect(pair({ q: 'x' }, { caseId: 'a', expect: { kind: 'refusal' } })).toEqual([]);
  });

  it('never reports the value it found', () => {
    expect(JSON.stringify(pair({ secret: 'a distinctive answer' }, value('a', 'a distinctive answer')))).not.toContain('distinctive');
  });
});

describe('the set hash', () => {
  it('is the SHA-256 of the sorted parts joined by a newline, whatever their order', () => {
    expect(setHash([])).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(setHash(['b', 'a'])).toBe('7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78');
    expect(setHash(['a', 'b'])).toBe('7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78');
    expect(setHash(['["s","q2","w",{"x":1}]', '["s","q1","w","refuse"]'])).toBe('a6fa7bf5e3887479554831bee9586a40e019fd156022e692b2e6b163a196f2bc');
  });

  it('hashes the UTF-8 bytes of a part with a non-ASCII character', () => {
    expect(setHash(['café', 'cafe', 'z'])).toBe('096d1c6e959d9534594430cdc46bc9c8da6de078fe148cb8a3ce5ed6561527ef');
  });
});
