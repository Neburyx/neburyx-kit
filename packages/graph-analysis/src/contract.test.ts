import { describe, expect, it, vi } from 'vitest';
import { createLoopSample, degreeSample, memberDegreeSample, sharedValueSample } from './testing/sample-algorithms.ts';
import { createSyncSample } from './testing/sync-sample.ts';
import { ContractFailure, algorithmContractCases, runAlgorithmContract, type ContractSubject } from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const subjects: readonly (readonly [string, ContractSubject])[] = [
  ['the cooperative degree sample', { algorithm: degreeSample, settings: { minDegree: 1 } }],
  ['the degree sample that needs member data', { algorithm: memberDegreeSample, settings: { minDegree: 1 }, needsMemberData: true }],
  ['the synchronous degree sample in a worker', { algorithm: createSyncSample('degreeInWorker'), settings: { minDegree: 1 } }],
  ['the shared value sample', { algorithm: sharedValueSample, settings: { key: 'k' }, valueKey: 'k', readsTime: true }],
  ['a search bounded by path length', { algorithm: createLoopSample(), settings: { batches: 3, unit: 'path' }, usesPathLength: true }],
  ['an enumeration of cycles', { algorithm: createLoopSample(), settings: { batches: 3, unit: 'cycles' }, usesCycles: true }],
];

describe('the contract suite', () => {
  it.each(subjects)('is met by %s', async (_label, subject) => {
    await expect(runAlgorithmContract(subject)).resolves.toBeUndefined();
  });

  it('runs the cases a subject declares and no others', () => {
    const names = (subject: ContractSubject): string[] => algorithmContractCases(subject).map((entry) => entry.name);
    const plain = names({ algorithm: degreeSample, settings: {} });
    expect(plain).toEqual(expect.arrayContaining(['result-is-valid', 'incomplete-links-are-skipped', 'same-input-same-result', 'folded-edges', 'limit-elements', 'limit-edges', 'limit-steps', 'cancellation-after-the-algorithm-started', 'deadline-after-the-algorithm-started']));
    expect(plain).not.toEqual(expect.arrayContaining(['masked-and-unavailable-values']));
    expect(names({ algorithm: degreeSample, settings: {}, valueKey: 'k', readsTime: true, usesPathLength: true, usesCycles: true })).toEqual(expect.arrayContaining(['masked-and-unavailable-values', 'missing-time', 'limit-path-length', 'limit-cycles']));
  });

  it('is an error type that names the case', () => {
    expect(new ContractFailure('some-case', 'detail').message).toBe('contract case "some-case": detail');
  });
});
