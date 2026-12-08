import assert from 'node:assert/strict';
import { REFUSAL_CODES, parseAnalysisResult, type AnalysisResult, type JsonObject, type Projection } from '@neburyx-kit/contracts';
import type { Algorithm } from '../algorithm.ts';
import { canonicalJson } from '../canonical.ts';
import { AnalysisFaultError, AnalysisRequestError } from '../errors.ts';
import { createAlgorithmRegistry } from '../registry.ts';
import { createAnalysisRunner, serializeAnalysisResult, type AnalysisRunner } from '../runner.ts';
import { MASKED_PAIRS, chainProjection, contractProjections, denseProjection, ringProjection, untimedProjection, valueProjection } from './contract-projections.ts';

/** What an algorithm declares about itself; the suite runs the cases that apply. */
export interface ContractSubject {
  readonly algorithm: Algorithm;
  /** Settings the algorithm accepts, used for every run of the suite. */
  readonly settings: JsonObject;
  /** The key of the node values the algorithm reads, when it reads any: masked and unavailable values on it must be skipped and never grouped. */
  readonly valueKey?: string;
  /** True when the algorithm reads the time of edges. */
  readonly readsTime?: boolean;
  /** True when it reads aggregate members; it must then declare `needsMemberData`. */
  readonly needsMemberData?: boolean;
  /** True when, needing members, it keeps a folded edge without complete member data and counts it by its observed span; it must then declare `foldedBySpan`. */
  readonly foldedBySpan?: boolean;
  /** True when it bounds a search by `maxPathLength` and reports `limit-path-length`. */
  readonly usesPathLength?: boolean;
  /** True when it enumerates cycles and reports `limit-cycles`. */
  readonly usesCycles?: boolean;
}

export interface ContractCase {
  readonly name: string;
  readonly run: () => Promise<void>;
}

/** Thrown when a case of the contract is not met; names the case and what was found. */
export class ContractFailure extends Error {
  readonly assertion: string;
  constructor(assertion: string, detail: string) {
    super(`contract case "${assertion}": ${detail}`);
    this.name = 'ContractFailure';
    this.assertion = assertion;
  }
}

const CLOCK_JUMP_MS = 1_000_000;
const COOPERATIVE_RUN_LENGTH = 80;

interface Run {
  readonly result: AnalysisResult;
}

function describeError(error: unknown): string {
  if (error instanceof AnalysisFaultError || error instanceof AnalysisRequestError) return `${error.name} ${error.code} at ${error.path}`;
  return error instanceof Error ? error.message : 'an unknown error';
}

export function algorithmContractCases(subject: ContractSubject): ContractCase[] {
  const { algorithm } = subject;
  const make = (clock?: () => number): AnalysisRunner => createAnalysisRunner({ registry: createAlgorithmRegistry([algorithm]), ...(clock === undefined ? {} : { clock }), limits: { defaults: { deadlineMs: 20_000 } } });
  const request = (projection: Projection, extra: object = {}) => ({ algorithm: algorithm.name, version: algorithm.version, settings: subject.settings, projection, ...extra });

  async function run(name: string, projection: Projection, extra: object = {}, runner: AnalysisRunner = make()): Promise<Run> {
    try {
      return { result: await runner.run(request(projection, extra)) };
    } catch (error) {
      if (error instanceof AnalysisRequestError && error.code === 'invalid-settings') throw new ContractFailure('subject-declaration', `the settings of the subject do not fit the algorithm's schema (${describeError(error)}); the subject is wrongly declared`);
      throw new ContractFailure(name, describeError(error));
    }
  }

  const states: readonly (readonly [string, () => Projection])[] = [
    ['two-leg link', contractProjections.twoLegLink],
    ['one leg', contractProjections.oneLeg],
    ['masked leg', contractProjections.maskedLeg],
    ['unauthorized leg', contractProjections.unauthorizedLeg],
    ['partial page', contractProjections.partialPage],
    ['aggregate with no member data', contractProjections.aggregateNone],
    ['aggregate with partial member data', contractProjections.aggregatePartial],
    ['aggregate with complete member data', contractProjections.aggregateComplete],
    ['ring', contractProjections.ring],
    ['untimed edges', contractProjections.untimed],
  ];

  const cases: ContractCase[] = [];
  const add = (name: string, body: () => Promise<void>): void => void cases.push({ name, run: body });

  add('result-is-valid', async () => {
    for (const [label, build] of states) {
      const projection = build();
      const { result } = await run('result-is-valid', projection);
      const parsed = parseAnalysisResult(result);
      assert.ok(parsed.ok, `${label}: the result is not accepted by the analysis result contract`);
      assert.deepEqual(result.algorithm, { name: algorithm.name, version: algorithm.version }, `${label}: the result names another algorithm`);
      assert.equal(canonicalJson(result.settings['algorithm']), canonicalJson(subject.settings), `${label}: the settings are not echoed`);
      assert.equal(result.input.scope, 'input', `${label}: the input coverage is not of scope input`);
      assert.equal(result.input.retrieved.scope, 'input', `${label}: retrieved is not of scope input`);
      assert.equal(canonicalJson(result.input.notRetrieved), canonicalJson(projection.coverage.notRetrieved), `${label}: notRetrieved changed its label`);
      assert.equal(result.input.uncounted, projection.coverage.uncounted, `${label}: uncounted changed`);
    }
  });

  add('incomplete-links-are-skipped', async () => {
    const cases: readonly (readonly [string, Projection, number])[] = [['one leg', contractProjections.oneLeg(), 1], ['masked leg', contractProjections.maskedLeg(), 1], ['unauthorized leg', contractProjections.unauthorizedLeg(), 1], ['partial page', contractProjections.partialPage(), 1]];
    for (const [label, projection, count] of cases) {
      const { result } = await run('incomplete-links-are-skipped', projection);
      const entry = result.skipped.find((skip) => skip.code === 'incomplete-link');
      assert.deepEqual(entry?.count, { quality: 'exact', value: count, scope: 'input' }, `${label}: the incomplete link is not counted as skipped, exact within the input`);
    }
    const { result } = await run('incomplete-links-are-skipped', contractProjections.twoLegLink());
    assert.equal(result.skipped.some((skip) => skip.code === 'incomplete-link'), false, 'a complete two-leg link is counted as skipped');
  });

  add('same-input-same-result', async () => {
    for (const [label, build] of states) {
      const projection = build();
      const first = serializeAnalysisResult((await run('same-input-same-result', projection)).result);
      const second = serializeAnalysisResult((await run('same-input-same-result', projection)).result);
      assert.equal(second, first, `${label}: the same input gave two results`);
      const reordered: Projection = { ...projection, nodes: [...projection.nodes].reverse(), edges: [...projection.edges].reverse() };
      assert.equal(serializeAnalysisResult((await run('same-input-same-result', reordered)).result), first, `${label}: listing nodes and edges in another order changed the result`);
    }
  });

  if (subject.valueKey !== undefined) {
    const key = subject.valueKey;
    add('masked-and-unavailable-values', async () => {
      const { result } = await run('masked-and-unavailable-values', valueProjection(key));
      for (const code of ['masked-value', 'unavailable-value'] as const) {
        const entry = result.skipped.find((skip) => skip.code === code);
        assert.ok(entry !== undefined && entry.count.quality === 'exact' && entry.count.value >= 1 && entry.count.scope === 'input', `no ${code} skip is counted, exact within the input`);
      }
      for (const finding of result.findings) {
        const text = canonicalJson(finding.payload);
        for (const [first, second] of MASKED_PAIRS) assert.ok(!(text.includes(`"${first}"`) && text.includes(`"${second}"`)), `a finding groups ${first} and ${second}, whose values are not present`);
      }
    });
  }

  if (subject.readsTime === true) {
    add('missing-time', async () => {
      const { result } = await run('missing-time', untimedProjection());
      const entry = result.skipped.find((skip) => skip.code === 'missing-time');
      assert.ok(entry !== undefined && entry.count.quality === 'exact' && entry.count.value >= 1, 'no missing-time skip is counted for edges with no time');
    });
  }

  add('folded-edges', async () => {
    for (const [label, build] of [['no member data', contractProjections.aggregateNone], ['partial member data', contractProjections.aggregatePartial]] as const) {
      const { result } = await run('folded-edges', build());
      if (subject.needsMemberData === true && subject.foldedBySpan === true) {
        assert.notEqual(result.completion.status, 'refused', `${label}: an algorithm that counts folded edges by their span refused the run`);
        assert.ok(!result.skipped.some((skip) => skip.code === 'member-data-unavailable'), `${label}: an aggregate counted by its span is left out as member-data-unavailable`);
      } else if (subject.needsMemberData === true) {
        assert.equal(result.completion.status, 'partial', `${label}: an algorithm that needs members did not return a partial result`);
        assert.ok(result.skipped.some((skip) => skip.code === 'member-data-unavailable'), `${label}: the aggregate without member data is not counted`);
      } else assert.equal(result.completion.status, 'complete', `${label}: an algorithm that needs no members did not complete`);
    }
    const complete = await run('folded-edges', contractProjections.aggregateComplete());
    assert.equal(complete.result.completion.status, 'complete', 'complete member data did not give a complete result');
    if (subject.needsMemberData === true && subject.foldedBySpan !== true) {
      const only = await run('folded-edges', contractProjections.aggregatesOnly());
      assert.deepEqual(only.result.completion, { status: 'refused', code: 'member-data-unavailable' }, 'with no edge left the result is not refused for missing member data');
      assert.deepEqual(only.result.findings, [], 'a refused result holds findings');
    }
  });

  const limitCase = async (name: string, projection: Projection, limits: object, code: string): Promise<void> => {
    const { result } = await run(name, projection, { limits });
    const { completion } = result;
    if (completion.status === 'complete' && (code === 'limit-path-length' || code === 'limit-cycles')) throw new ContractFailure('subject-declaration', `the subject declares ${code} but the algorithm never reports it; the subject is wrongly declared`);
    if (completion.status === 'complete') assert.fail(`the run was complete past ${code}`);
    if (completion.status === 'refused') assert.equal(completion.code, code, `refused with ${completion.code}, not ${code}`);
    else assert.ok(completion.notDone.some((entry) => entry.code === code), `partial without ${code} among what was not done`);
  };

  add('limit-elements', () => limitCase('limit-elements', ringProjection(6), { maxElements: 2 }, 'limit-elements'));
  add('limit-edges', () => limitCase('limit-edges', ringProjection(6), { maxEdges: 2 }, 'limit-edges'));
  add('limit-steps', () => limitCase('limit-steps', ringProjection(6), { maxSteps: 1 }, 'limit-steps'));
  if (subject.usesPathLength === true) add('limit-path-length', () => limitCase('limit-path-length', chainProjection(12), { maxPathLength: 1 }, 'limit-path-length'));
  if (subject.usesCycles === true) add('limit-cycles', () => limitCase('limit-cycles', denseProjection(5), { maxCycles: 1 }, 'limit-cycles'));
  add('limit-refusals-hold-no-findings', async () => {
    const { result } = await run('limit-refusals-hold-no-findings', ringProjection(6), { limits: { maxElements: 2 } });
    assert.deepEqual(result.findings, [], 'a refused result holds findings');
    assert.ok(REFUSAL_CODES.some((code) => result.completion.status === 'refused' && result.completion.code === code), 'the result is not refused with a code of the contract');
  });

  add('cancellation-after-the-algorithm-started', async () => {
    const controller = new AbortController();
    const { result } = await run('cancellation-after-the-algorithm-started', chainProjection(COOPERATIVE_RUN_LENGTH), { signal: controller.signal, onProgress: () => controller.abort() });
    assert.deepEqual(result.completion, { status: 'refused', code: 'cancelled' }, `the run was not cancelled (${result.completion.status}); an algorithm must call checkpoint between batches`);
    assert.deepEqual(result.findings, [], 'a cancelled result holds findings');
  });

  add('deadline-after-the-algorithm-started', async () => {
    let now = 0;
    const runner = make(() => now);
    const projection = chainProjection(COOPERATIVE_RUN_LENGTH);
    if (algorithm.kind === 'cooperative') {
      const { result } = await run('deadline-after-the-algorithm-started', projection, { limits: { deadlineMs: 1_000 }, onProgress: () => (now += CLOCK_JUMP_MS) }, runner);
      assert.deepEqual(result.completion, { status: 'refused', code: 'deadline' }, `the deadline did not stop the run (${result.completion.status}); an algorithm must call checkpoint between batches`);
    } else {
      const { result } = await run('deadline-after-the-algorithm-started', projection, { limits: { deadlineMs: 1 } }, runner);
      assert.deepEqual(result.completion, { status: 'refused', code: 'deadline' }, 'a worker was not stopped at its deadline');
    }
  });

  return cases;
}

/** Runs every case that applies to the subject, in order, and throws `ContractFailure` at the first that is not met. */
export async function runAlgorithmContract(subject: ContractSubject): Promise<void> {
  for (const contractCase of algorithmContractCases(subject)) {
    try {
      await contractCase.run();
    } catch (error) {
      if (error instanceof ContractFailure) throw error;
      throw new ContractFailure(contractCase.name, describeError(error));
    }
  }
}
