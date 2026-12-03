import { parseProjection } from '@neburyx-kit/contracts';
import { loadConfiguration, scanText } from '@neburyx-kit/vocabulary-check';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { centralityCases, generate, serializeFixtureSet } from './index.ts';
import { PINNED_SEEDS, projectionValidator, retrievedFromEdges } from './testing/support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const validate = projectionValidator();
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const configuration = loadConfiguration(repoRoot);

describe.each(PINNED_SEEDS)('the centrality cases at seed %i', (seed) => {
  const set = generate(seed, centralityCases);

  it('give the same bytes twice, and name the cases of the list in order', () => {
    expect(serializeFixtureSet(generate(seed, centralityCases))).toBe(serializeFixtureSet(set));
    expect(set.cases.map((entry) => entry.name)).toEqual(centralityCases.map((entry) => entry.name));
  });

  it('are accepted by the contract and by the JSON Schema', () => {
    for (const entry of set.cases) {
      expect(parseProjection(entry.projection), entry.name).toMatchObject({ ok: true });
      expect(validate(entry.projection), entry.name).toBe(true);
    }
  });

  it('state a retrieved count equal to the coverage rule read from their edges', () => {
    for (const entry of set.cases) expect(entry.projection.coverage.retrieved, entry.name).toEqual(retrievedFromEdges(entry.projection, 'input'));
  });

  it('hold no word of the domain word list', () => {
    expect(scanText('centrality-set.json', serializeFixtureSet(set), configuration)).toEqual([]);
  });

  it('state an answer whose rows name every node of the case once', () => {
    for (const entry of set.cases) {
      const names = entry.projection.nodes.map((node) => node.ref.stableId).sort();
      for (const answer of entry.expected.centrality ?? []) expect(answer.rows.map((row) => row.node).sort(), `${entry.name} ${answer.measure}`).toEqual(names);
    }
  });
});
