import { MAX_COUNT_VALUE, operationDescriptorSchema, type CountLabel, type OperationDescriptor, parseReadResult, type ReadResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_PAGES, MAX_PAGES_CEILING, READS, ReadDispatchError, createReadDispatch, createTurnBudget, type ReadDispatchOptions } from './index.ts';
import { OPERATION, OTHER_OPERATION, coverageOf, estimated, exact, lowerBound, pageOf, scriptedReader, unknown } from '../test-support/read-fixtures.ts';

const ok = (ids: readonly string[], extra: Record<string, unknown> = {}, coverage = coverageOf()) => ({ status: 'ok', ...pageOf(ids, coverage), ...extra });
const operationOf = (name: string, parameters: unknown): OperationDescriptor => operationDescriptorSchema.parse({ name, version: '1.0.0', parameters });
const idsOf = (read: ReadResult): string[] => ('elements' in read ? read.elements.flatMap((element) => ('values' in element && 'stableId' in element.ref ? [element.ref.stableId] : [])) : []);

function dispatchOf(results: readonly unknown[], overrides: Partial<ReadDispatchOptions> = {}) {
  const reader = scriptedReader(results);
  const dispatch = createReadDispatch({ operations: [OPERATION, OTHER_OPERATION], reader, budget: createTurnBudget({}), signal: new AbortController().signal, bindings: { read_items: { operation: 'list_items' } }, maxPages: 1, ...overrides });
  return { reader, dispatch };
}

describe('a read through the host-fixed binding', () => {
  it('sends the reader one request of the binding\'s operation and version with the parameters given, and returns its result', async () => {
    const { reader, dispatch } = dispatchOf([ok(['a'])]);
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(reader.requests).toEqual([{ operation: 'list_items', version: '1.0.0', parameters: { limit: 5 } }]);
    expect(idsOf(read)).toEqual(['a']);
  });

  it('refuses a tool with no binding, and a binding whose operation or version is not registered, without calling the reader', async () => {
    const { reader, dispatch } = dispatchOf([], { bindings: { read_items: { operation: 'list_items' }, gone: { operation: 'unregistered' }, old: { operation: 'list_items', version: '0.1.0' } } });
    expect(await dispatch.readThrough('unbound', { limit: 5 })).toEqual({ status: 'refused', code: 'no-binding' });
    expect(await dispatch.readThrough('gone', {})).toEqual({ status: 'refused', code: 'no-operation' });
    expect(await dispatch.readThrough('old', { limit: 5 })).toEqual({ status: 'refused', code: 'no-operation' });
    expect(reader.requests).toEqual([]);
  });

  it('carries the version a binding names, and refuses a binding with no version over several', async () => {
    const second: OperationDescriptor = { ...OPERATION, version: '2.0.0' };
    const named = dispatchOf([ok(['a'])], { operations: [OPERATION, second], bindings: { read_items: { operation: 'list_items', version: '2.0.0' } } });
    await named.dispatch.readThrough('read_items', { limit: 1 });
    expect(named.reader.requests[0]?.version).toBe('2.0.0');
    expect(() => dispatchOf([], { operations: [OPERATION, second] })).toThrow(expect.objectContaining({ code: 'ambiguous-version', operation: 'list_items' }));
    expect(() => dispatchOf([], { operations: [OPERATION, second] })).toThrow(ReadDispatchError);
  });

  it('never lets parameters replace the bound operation', async () => {
    const { reader, dispatch } = dispatchOf([]);
    expect(await dispatch.readThrough('read_items', { limit: 5, operation: 'other_items' })).toEqual({ status: 'refused', code: 'invalid-parameters' });
    expect(reader.requests).toEqual([]);
  });

  it('passes a continuation to the reader unchanged', async () => {
    const { reader, dispatch } = dispatchOf([ok(['a'])]);
    await dispatch.readThrough('read_items', { limit: 5 }, { continuation: 'opaque-token' });
    expect(reader.requests[0]?.continuation).toBe('opaque-token');
  });
});

describe('typed parameters are checked before any read', () => {
  const cases: readonly (readonly [string, unknown, string])[] = [
    ['a string where a number is asked', { limit: '5' }, 'invalid-parameters'],
    ['a missing required parameter', {}, 'invalid-parameters'],
    ['an out-of-range number', { limit: 1000 }, 'invalid-parameters'],
    ['a field the schema does not name', { limit: 5, query: 'free text' }, 'invalid-parameters'],
    ['a nested field the schema does not name', { limit: 5, filter: { name: 'x', raw: 'free text' } }, 'invalid-parameters'],
    ['a wrong type nested in an object', { limit: 5, filter: { name: 3 } }, 'invalid-parameters'],
    ['a function inside the parameters', { limit: 5, filter: { name: () => 'x' } }, 'invalid-parameters'],
    ['undefined inside the parameters', { limit: 5, filter: undefined }, 'invalid-parameters'],
    ['a date inside the parameters', { limit: 5, filter: { name: new Date() } }, 'invalid-parameters'],
    ['parameters that are not an object', 'free text', 'invalid-request'],
  ];

  it.each(cases)('refuses %s and does not call the reader', async (_name, parameters, code) => {
    const { reader, dispatch } = dispatchOf([]);
    expect(await dispatch.readThrough('read_items', parameters)).toEqual({ status: 'refused', code });
    expect(reader.requests).toEqual([]);
  });

  it('refuses an empty continuation as an invalid request', async () => {
    const { reader, dispatch } = dispatchOf([]);
    expect(await dispatch.readThrough('read_items', { limit: 5 }, { continuation: '' })).toEqual({ status: 'refused', code: 'invalid-request' });
    expect(reader.requests).toEqual([]);
  });

  it('calls the reader once for valid typed parameters', async () => {
    const { reader, dispatch } = dispatchOf([ok(['a'])]);
    await dispatch.readThrough('read_items', { limit: 5, filter: { name: 'x' } });
    expect(reader.requests).toHaveLength(1);
  });

  const closed = { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false };
  const openCases: readonly (readonly [string, unknown, string])[] = [
    ['the root', { type: 'object', properties: {} }, ''],
    ['a nested property', { ...closed, properties: { filter: { type: 'object', properties: {} } } }, 'properties.filter'],
    ['a property with no type', { ...closed, properties: { filter: {} } }, 'properties.filter'],
    ['a property with only a description', { ...closed, properties: { filter: { description: 'x' } } }, 'properties.filter'],
    ['items', { ...closed, properties: { list: { type: 'array', items: { type: 'object' } } } }, 'properties.list.items'],
    ['a definition', { ...closed, properties: { x: { $ref: '#/$defs/t' } }, $defs: { t: { type: 'object' } } }, '$defs.t'],
    ['an anyOf branch', { ...closed, properties: { x: { anyOf: [{ type: 'string' }, { type: 'object' }] } } }, 'properties.x.anyOf.1'],
    ['an untyped anyOf branch', { ...closed, properties: { x: { anyOf: [{ type: 'string' }, {}] } } }, 'properties.x.anyOf.1'],
    ['an additionalProperties schema', { ...closed, properties: { x: { type: 'object', additionalProperties: { type: 'string' } } } }, 'properties.x'],
  ];

  it.each(openCases)('refuses a bound operation whose schema leaves %s open, with the operation and the path', (_name, parameters, path) => {
    expect(() => dispatchOf([], { operations: [operationOf('open_op', parameters)], bindings: { read_items: { operation: 'open_op' } } })).toThrow(expect.objectContaining({ code: 'open-parameters', operation: 'open_op', path }));
  });

  it('accepts a schema whose every node that could hold an object is closed or a scalar, an array or an enum', () => {
    const parameters = { ...closed, properties: { s: { type: 'string' }, n: { type: 'integer' }, e: { enum: ['a', 'b'] }, c: { const: 1 }, l: { type: 'array', items: { type: 'string' } }, o: { anyOf: [{ type: 'string' }, closed] }, r: { $ref: '#/$defs/t' } }, $defs: { t: closed } };
    expect(() => dispatchOf([], { operations: [operationOf('good_op', parameters)], bindings: { read_items: { operation: 'good_op' } } })).not.toThrow();
  });
});

describe('pages are bounded and merged honestly', () => {
  const page = (ids: string[], continuation: string | undefined, coverage = coverageOf()) => ok(ids, continuation === undefined ? {} : { continuation }, coverage);

  it('follows continuations up to maxPages, each request with the continuation of the page before, and merges the elements in order', async () => {
    const { reader, dispatch } = dispatchOf([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], undefined)], { maxPages: 3 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(reader.requests.map((request) => request.continuation)).toEqual([undefined, 'c1', 'c2']);
    expect(idsOf(read)).toEqual(['a', 'b', 'c']);
    expect(parseReadResult(read).ok).toBe(true);
  });

  it.each([[0], [1.5], [-1], [Number.NaN]])('refuses a maxPages of %s when the dispatch is built, naming the limit', (maxPages) => {
    expect(() => dispatchOf([], { maxPages })).toThrow(expect.objectContaining({ code: 'invalid-limit', path: 'maxPages' }));
    expect(() => dispatchOf([], { maxPages })).toThrow('read dispatch refused: invalid-limit at maxPages');
  });

  it('refuses a maxPages past the ceiling and accepts the ceiling', () => {
    expect(MAX_PAGES_CEILING).toBe(20);
    expect(() => dispatchOf([], { maxPages: MAX_PAGES_CEILING + 1 })).toThrow(expect.objectContaining({ code: 'invalid-limit', path: 'maxPages' }));
    expect(() => dispatchOf([], { maxPages: MAX_PAGES_CEILING })).not.toThrow();
  });

  it('follows at most the default number of pages when maxPages is not set, and labels the count lowerBound', async () => {
    expect(DEFAULT_MAX_PAGES).toBe(5);
    const pages = Array.from({ length: 8 }, (_unused, index) => page([`e${index}`], `c${index}`));
    const { reader, dispatch } = dispatchOf(pages, { maxPages: undefined });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(reader.requests).toHaveLength(DEFAULT_MAX_PAGES);
    expect(read).toMatchObject({ status: 'ok', continuation: `c${DEFAULT_MAX_PAGES - 1}` });
    if (read.status !== 'ok') throw new Error('expected an ok read');
    expect(read.coverage.notRetrieved.quality).not.toBe('exact');
    expect(['lowerBound', 'unknown']).toContain(read.coverage.notRetrieved.quality);
  });

  it('ends ok with the continuation when maxPages is reached and a continuation is left', async () => {
    const { reader, dispatch } = dispatchOf([page(['a'], 'c1'), page(['b'], 'c2')], { maxPages: 2 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(reader.requests).toHaveLength(2);
    expect(read).toMatchObject({ status: 'ok', continuation: 'c2' });
  });

  it('labels an exact notRetrieved lowerBound when maxPages ends a single-page read with a continuation left', async () => {
    const exactRest = page(['a'], 'c1', coverageOf({ notRetrieved: exact(40, 'not-retrieved') }));
    const read = await dispatchOf([exactRest], { maxPages: 1 }).dispatch.readThrough('read_items', { limit: 5 });
    expect(parseReadResult(read).ok).toBe(true);
    if (read.status !== 'ok') throw new Error(`expected an ok read: ${JSON.stringify(read)}`);
    expect(read.continuation).toBe('c1');
    expect(read.coverage.notRetrieved).toMatchObject({ quality: 'lowerBound', value: 40 });
  });

  it('passes a single page through as it came', async () => {
    const single = page(['a'], 'c1', coverageOf({ retrieved: estimated(7), uncounted: 2 }));
    const { dispatch } = dispatchOf([single]);
    expect(await dispatch.readThrough('read_items', { limit: 5 })).toEqual(single);
  });

  it('sends the host limits with every request, and none when none are set', async () => {
    const limited = dispatchOf([page(['a'], 'c1'), page(['b'], undefined)], { maxPages: 2, pageSize: 10, deadlineMs: 2000 });
    await limited.dispatch.readThrough('read_items', { limit: 5 });
    expect(limited.reader.requests.map((request) => request.limits)).toEqual([{ pageSize: 10, deadlineMs: 2000 }, { pageSize: 10, deadlineMs: 2000 }]);
    const bare = dispatchOf([page(['a'], undefined)]);
    await bare.dispatch.readThrough('read_items', { limit: 5 });
    expect(bare.reader.requests[0]).not.toHaveProperty('limits');
    expect(() => dispatchOf([], { maxPages: 1, pageSize: 0 })).toThrow(expect.objectContaining({ code: 'invalid-limit' }));
  });

  const MAX = MAX_COUNT_VALUE;
  const sums: readonly (readonly [string, readonly CountLabel[], CountLabel])[] = [
    ['all exact', [exact(2), exact(3)], exact(5)],
    ['exact and lower bound', [exact(2), lowerBound(3)], lowerBound(5)],
    ['all lower bounds', [lowerBound(2), lowerBound(3)], lowerBound(5)],
    ['exact and estimated', [exact(2), estimated(3)], estimated(5)],
    ['all estimated, with the time dropped', [{ quality: 'estimated', value: 2, scope: 'page', observedAt: '2026-01-01T00:00:00Z' }, estimated(3)], estimated(5)],
    ['lower bound and estimated', [lowerBound(2), estimated(3)], unknown()],
    ['an unknown', [exact(2), unknown()], unknown()],
    ['an exact sum past the ceiling', [exact(MAX), exact(1)], lowerBound(MAX)],
    ['a lower bound sum past the ceiling', [lowerBound(MAX), exact(1)], lowerBound(MAX)],
    ['an estimated sum past the ceiling', [estimated(MAX), exact(1)], unknown()],
  ];

  it.each(sums)('labels the merged retrieved count of %s', async (_name, labels, expected) => {
    const pages = labels.map((label, index) => page([`p${index}`], index < labels.length - 1 ? `c${index}` : undefined, coverageOf({ retrieved: label })));
    const { dispatch } = dispatchOf(pages, { maxPages: labels.length });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'ok', coverage: { scope: 'page', retrieved: expected } });
    expect(parseReadResult(read).ok).toBe(true);
  });

  it('takes the last page\'s notRetrieved as a lower bound, never a sum or an earlier value, and unknown when it is only estimated', async () => {
    const run = async (last: CountLabel) => {
      const pages = [page(['a'], 'c1', coverageOf({ notRetrieved: exact(50, 'not-retrieved') })), page(['b'], undefined, coverageOf({ notRetrieved: last }))];
      const read = await dispatchOf(pages, { maxPages: 2 }).dispatch.readThrough('read_items', { limit: 5 });
      if (read.status !== 'ok') throw new Error('expected an ok read');
      return read;
    };
    expect((await run(exact(0, 'not-retrieved'))).coverage.notRetrieved).toEqual(lowerBound(0, 'not-retrieved'));
    expect((await run(lowerBound(4, 'not-retrieved'))).coverage.notRetrieved).toEqual(lowerBound(4, 'not-retrieved'));
    expect((await run(estimated(4, 'not-retrieved'))).coverage.notRetrieved).toEqual(unknown('not-retrieved'));
    expect((await run(unknown('not-retrieved'))).coverage.notRetrieved).toEqual(unknown('not-retrieved'));
  });

  it('stops following pages at one that has uncounted entities and keeps its value', async () => {
    const stoppedAt = dispatchOf([page(['a'], 'c1', coverageOf({ uncounted: 2 })), page(['b'], undefined)], { maxPages: 2 });
    expect(await stoppedAt.dispatch.readThrough('read_items', { limit: 5 })).toMatchObject({ status: 'ok', continuation: 'c1', coverage: { uncounted: 2 } });
    expect(stoppedAt.reader.requests).toHaveLength(1);
    const later = dispatchOf([page(['a'], 'c1'), page(['b'], 'c2', coverageOf({ uncounted: 3 })), page(['c'], undefined)], { maxPages: 3 });
    const read = await later.dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'ok', continuation: 'c2', coverage: { uncounted: 3 } });
    expect(later.reader.requests).toHaveLength(2);
  });

  it('stops before merging a page of another scope, with the continuation that requested it', async () => {
    const other = page(['b'], undefined, coverageOf({ scope: 'input', retrieved: exact(1, 'input') }));
    const { dispatch } = dispatchOf([page(['a'], 'c1'), other], { maxPages: 2 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'partial', continuation: 'c1', notRead: [{ code: 'coverage-scope-changed' }] });
    expect(idsOf(read)).toEqual(['a']);
    expect(parseReadResult(read).ok).toBe(true);
  });
});

describe('every read is charged', () => {
  const page = (ids: string[], continuation: string | undefined) => ok(ids, continuation === undefined ? {} : { continuation });

  it('spends one unit of reads before the reader is called', async () => {
    const budget = createTurnBudget({ [READS]: 1 });
    const { reader, dispatch } = dispatchOf([ok(['a']), ok(['b'])], { budget });
    await dispatch.readThrough('read_items', { limit: 5 });
    expect(budget.spend(READS).ok).toBe(false);
    expect(await dispatch.readThrough('read_items', { limit: 5 })).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.requests).toHaveLength(1);
  });

  it('refuses a read when no unit is left and does not call the reader', async () => {
    const { reader, dispatch } = dispatchOf([], { budget: createTurnBudget({ [READS]: 0 }) });
    expect(await dispatch.readThrough('read_items', { limit: 5 })).toEqual({ status: 'refused', code: 'budget' });
    expect(reader.requests).toEqual([]);
  });

  it('charges each page of a read: three pages cost three units', async () => {
    const budget = createTurnBudget({ [READS]: 3 });
    const { dispatch } = dispatchOf([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], undefined)], { budget, maxPages: 3 });
    await dispatch.readThrough('read_items', { limit: 5 });
    expect(budget.spend(READS).ok).toBe(false);
  });

  it('keeps the pages read when the budget ends mid-read: partial, with coverage, a budget notRead and the continuation that requested the unread page', async () => {
    const { reader, dispatch } = dispatchOf([page(['a'], 'c1'), page(['b'], undefined)], { budget: createTurnBudget({ [READS]: 1 }), maxPages: 2 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'partial', continuation: 'c1', notRead: [{ code: 'budget' }], coverage: { retrieved: exact(1) } });
    expect(idsOf(read)).toEqual(['a']);
    expect(reader.requests).toHaveLength(1);
    expect(parseReadResult(read).ok).toBe(true);
  });

  it('spends only the reads dimension', async () => {
    const budget = createTurnBudget({ modelCalls: 1, toolCalls: 1, [READS]: 5 });
    const { dispatch } = dispatchOf([ok(['a'])], { budget });
    await dispatch.readThrough('read_items', { limit: 5 });
    expect(budget.spend('modelCalls').ok && budget.spend('toolCalls').ok).toBe(true);
  });
});

describe('a reader that refuses, fails or breaks the contract', () => {
  const page = (ids: string[], continuation: string | undefined) => ok(ids, continuation === undefined ? {} : { continuation });

  it.each([[{ status: 'refused', code: 'not-allowed' }], [{ status: 'failed', code: 'source-down' }]])('returns a first page that is %j as it is', async (result) => {
    expect(await dispatchOf([result]).dispatch.readThrough('read_items', { limit: 5 })).toEqual(result);
  });

  it.each([
    ['a budget partial with no continuation', { status: 'partial', ...pageOf(['a']), notRead: [{ code: 'budget' }] }],
    ['an unknown field', { status: 'ok', ...pageOf(['a']), query: 'free text' }],
    ['a result with no status', { elements: [] }],
  ])('turns a first page with %s into a failed read', async (_name, result) => {
    expect(await dispatchOf([result]).dispatch.readThrough('read_items', { limit: 5 })).toEqual({ status: 'failed', code: 'invalid-read-result' });
  });

  it.each([
    ['refused', { status: 'refused', code: 'not-allowed' }, 'not-allowed'],
    ['failed', { status: 'failed', code: 'source-down' }, 'source-down'],
    ['broken', { status: 'ok', nonsense: true }, 'invalid-read-result'],
  ])('stops a read at a later page that is %s, keeping the earlier pages and the continuation that requested it', async (_name, result, code) => {
    const { dispatch } = dispatchOf([page(['a'], 'c1'), result], { maxPages: 2 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'partial', continuation: 'c1', notRead: [{ code }] });
    expect(idsOf(read)).toEqual(['a']);
    expect(parseReadResult(read).ok).toBe(true);
  });

  it('merges a later page that is partial, keeps its own notRead and continuation and reads no further', async () => {
    const later = { status: 'partial', ...pageOf(['b']), continuation: 'c9', notRead: [{ code: 'deadline' }] };
    const { reader, dispatch } = dispatchOf([page(['a'], 'c1'), later, page(['c'], undefined)], { maxPages: 3 });
    const read = await dispatch.readThrough('read_items', { limit: 5 });
    expect(read).toMatchObject({ status: 'partial', continuation: 'c9', notRead: [{ code: 'deadline' }] });
    expect(idsOf(read)).toEqual(['a', 'b']);
    expect(reader.requests).toHaveLength(2);
    expect(parseReadResult(read).ok).toBe(true);
  });

  it('rejects with the error a reader rejects with, as it was', async () => {
    const boom = new Error('boom');
    await expect(dispatchOf([boom]).dispatch.readThrough('read_items', { limit: 5 })).rejects.toBe(boom);
  });

  it('gives the reader the signal, and lets its rejection on an aborted signal propagate', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const reader = scriptedReader([new Error('stopped')]);
    const dispatch = createReadDispatch({ operations: [OPERATION], reader, budget: createTurnBudget({}), signal: controller.signal, bindings: { read_items: { operation: 'list_items' } }, maxPages: 1 });
    await expect(dispatch.readThrough('read_items', { limit: 5 })).rejects.toThrow('stopped');
    expect(reader.signals[0]).toBe(controller.signal);
  });
});
