import { describe, it, vi } from 'vitest';
import { findCycles } from './find-cycles.ts';
import { runAlgorithmContract } from './testing/contract.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe('the contract suite', () => {
  it('passes with the rule off', () => runAlgorithmContract({ algorithm: findCycles, settings: { maxLength: 4 }, usesPathLength: true, usesCycles: true }));

  it('passes with the rule on', () => runAlgorithmContract({ algorithm: findCycles, settings: { maxLength: 4, increasingTime: true }, readsTime: true, usesPathLength: true }));
});
