import { describe, expect, it } from 'vitest';
import { generateScreeningSet } from '@neburyx-kit/screening/testing';
import { z } from 'zod';
import { SCREEN_LIST_DESCRIPTOR, createScreenListTool } from './index.ts';
import { SCREEN_LIST_CASES, toolContractFailures } from './testing/index.ts';

const { list } = generateScreeningSet({ seed: 4, entries: 50, cases: 0 });

describe('the contract suite of screen_list', () => {
  it('finds nothing wrong with the tool, with lists loaded and with none', async () => {
    expect(await toolContractFailures(createScreenListTool({ lists: [list] }), SCREEN_LIST_CASES)).toEqual([]);
    expect(await toolContractFailures(createScreenListTool({ lists: [] }), SCREEN_LIST_CASES)).toEqual([]);
  });

  it('finds nothing wrong with a replacement that keeps the contract', async () => {
    const own = { ...createScreenListTool({ lists: [list] }), description: 'Another text for the same contract.', run: () => Promise.resolve({ status: 'refused' as const, code: 'no-list-loaded' }) };
    expect(await toolContractFailures(own, SCREEN_LIST_CASES)).toEqual([]);
  });

  it('lists a replacement that changes the output schema as a changed descriptor', async () => {
    const changed = { ...createScreenListTool({ lists: [list] }), descriptor: { ...SCREEN_LIST_DESCRIPTOR, outputSchema: { type: 'object', properties: {}, additionalProperties: false } } };
    const failures = await toolContractFailures(changed, SCREEN_LIST_CASES);
    expect(failures.some((failure) => failure.code === 'descriptor-changed')).toBe(true);
  });

  it('lists a replacement whose arguments let a raw query field through', async () => {
    const loose = { ...createScreenListTool({ lists: [list] }), schema: z.object({ names: z.array(z.string()).optional() }).loose() };
    const failures = await toolContractFailures(loose as never, SCREEN_LIST_CASES);
    expect(failures.length).toBeGreaterThan(0);
  });
});
