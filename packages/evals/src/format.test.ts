import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EVAL_FORMAT_VERSION, MAX_CASES, checkEvalInputs, checkEvalLabels, parseEvalInputs, parseEvalLabels } from './index.ts';
import { z } from 'zod';
import { defineShape } from '@neburyx-kit/contracts';
import { runEvalContractSuite } from './testing/index.ts';
import { EVAL_SHAPES } from './shapes.ts';

const schema = (name: string): { properties: Record<string, { maxItems?: number }> } => JSON.parse(readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'));
const label = (caseId: string) => ({ caseId, expect: { kind: 'refusal' as const } });

describe('the contract suite', () => {
  it('finds no problem in the shipped schemas, bindings and fixtures', () => {
    expect(runEvalContractSuite()).toEqual([]);
  });

  it('reports a fork folder that has a binding and no schema', () => {
    const problems = runEvalContractSuite({ folder: new URL('../src', import.meta.url).pathname, shapes: EVAL_SHAPES });
    expect(problems.map((problem) => problem.message)).toContain('has a binding and no schema file');
  });
});

describe('the contract suite on a binding that is looser than its schema', () => {
  it('reports that the binding and the schema disagree', () => {
    const looser = defineShape(z.object({ formatVersion: z.number(), setId: z.string(), cases: z.array(z.unknown()) }));
    const messages = runEvalContractSuite({ shapes: { ...EVAL_SHAPES, 'eval-inputs': looser } }).map((problem) => problem.message);
    expect(messages.some((message) => message.includes('the schema and the binding disagree'))).toBe(true);
    expect(messages.some((message) => message.includes('the binding differs from the schema'))).toBe(true);
  });
});

describe('the limits of the format', () => {
  it('refuses more than the case limit in both documents, and the schemas state the same limit', () => {
    const cases = Array.from({ length: MAX_CASES + 1 }, (_unused, index) => ({ id: `c${index}`, input: {} }));
    const labels = cases.map((item) => label(item.id));
    expect(parseEvalInputs({ formatVersion: 1, setId: 's', cases }).ok).toBe(false);
    expect(parseEvalLabels({ formatVersion: 1, setId: 's', labels }).ok).toBe(false);
    expect(parseEvalInputs({ formatVersion: 1, setId: 's', cases: cases.slice(0, MAX_CASES) }).ok).toBe(true);
    expect(schema('eval-inputs').properties.cases?.maxItems).toBe(MAX_CASES);
    expect(schema('eval-labels').properties.labels?.maxItems).toBe(MAX_CASES);
  });

  it('names the path and the code of a refusal and never the value', () => {
    const result = parseEvalInputs({ formatVersion: EVAL_FORMAT_VERSION, setId: 's', cases: [{ id: 'secret value with spaces', input: {} }] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([{ path: 'cases.0.id', code: 'invalid_format' }]);
    expect(JSON.stringify(result.issues)).not.toContain('secret');
  });
});

describe('the values the format refuses', () => {
  it('refuses an input or a label value that is not JSON', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const input of [{ a: Number.NaN }, { a: undefined }, { a: () => 1 }, { a: 1n }, cyclic, { a: new Date(0) }]) {
      expect(parseEvalInputs({ formatVersion: 1, setId: 's', cases: [{ id: 'c', input }] }).ok).toBe(false);
    }
    expect(parseEvalLabels({ formatVersion: 1, setId: 's', labels: [{ caseId: 'c', expect: { kind: 'value', value: Number.POSITIVE_INFINITY } }] }).ok).toBe(false);
  });

  it('reads an input with the key __proto__ as data and leaves Object.prototype alone', () => {
    const text = '{"formatVersion":1,"setId":"s","cases":[{"id":"c","input":{"__proto__":{"polluted":true}}}]}';
    const result = parseEvalInputs(JSON.parse(text));
    expect(Object.prototype).not.toHaveProperty('polluted');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(result.ok).toBe(true);
  });
});

describe('the semantic rules', () => {
  it('give each rule its own code and the path of the second occurrence', () => {
    const inputs = parseEvalInputs({ formatVersion: 1, setId: 's', cases: [{ id: 'a', input: {} }, { id: 'b', input: {} }, { id: 'a', input: {} }] });
    if (!inputs.ok) throw new Error('not parsed');
    expect(checkEvalInputs(inputs.value)).toEqual([{ code: 'duplicate-case-id', path: 'cases.2.id' }]);
    const labels = parseEvalLabels({
      formatVersion: 1,
      setId: 's',
      labels: [
        { caseId: 'a', expect: { kind: 'ranking', k: 2, relevant: ['x', 'y', 'x'] }, slices: ['one', '', 'one', 'two', 'two'] },
        { caseId: 'a', expect: { kind: 'refusal' } },
      ],
    });
    if (!labels.ok) throw new Error('not parsed');
    expect(checkEvalLabels(labels.value)).toEqual([
      { code: 'duplicate-case-id', path: 'labels.1.caseId' },
      { code: 'duplicate-relevant-id', path: 'labels.0.expect.relevant.2' },
      { code: 'empty-slice', path: 'labels.0.slices.1' },
      { code: 'duplicate-slice', path: 'labels.0.slices.2' },
      { code: 'duplicate-slice', path: 'labels.0.slices.4' },
    ]);
  });
});
