import { parseProjection } from '@neburyx-kit/contracts';
import { loadConfiguration, scanText } from '@neburyx-kit/vocabulary-check';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { communityCases, defaultCases, generate, serializeFixtureSet } from './index.ts';
import { PINNED_SEEDS, projectionValidator, retrievedFromEdges } from './testing/support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const validate = projectionValidator();
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const configuration = loadConfiguration(repoRoot);

describe.each(PINNED_SEEDS)('the community cases at seed %i', (seed) => {
  const set = generate(seed, communityCases);

  it('give the same bytes twice, and name the cases of the list in order', () => {
    expect(serializeFixtureSet(generate(seed, communityCases))).toBe(serializeFixtureSet(set));
    expect(set.cases.map((entry) => entry.name)).toEqual(communityCases.map((entry) => entry.name));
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
    expect(scanText('community-set.json', serializeFixtureSet(set), configuration)).toEqual([]);
  });

  it('state groups that hold each node at most once, sized largest first, with the rest counted as singletons', () => {
    for (const entry of set.cases) {
      const answer = entry.expected.communities;
      expect(answer, entry.name).toBeDefined();
      const listed = (answer?.groups ?? []).flat();
      expect(new Set(listed).size, entry.name).toBe(listed.length);
      expect(listed.length + (answer?.singletons ?? Number.NaN), entry.name).toBe(entry.projection.nodes.length);
      const sizes = (answer?.groups ?? []).map((group) => group.length);
      expect(sizes, entry.name).toEqual([...sizes].sort((left, right) => right - left));
    }
  });

  it('keeps the default set and its cases free of the community list', () => {
    expect(generate(seed, defaultCases).cases.some((entry) => entry.expected.communities !== undefined)).toBe(false);
  });
});

describe('the cliques case', () => {
  it.each(PINNED_SEEDS)('has the modularity 2 × (e / m − 1/4) of its partition at seed %i', (seed) => {
    const entry = generate(seed, communityCases).cases.find((item) => item.name === 'community-cliques');
    const edges = entry?.projection.edges.length ?? 0;
    const clique = (entry?.expected.communities?.groups[0]?.length ?? 0) * ((entry?.expected.communities?.groups[0]?.length ?? 0) - 1) / 2;
    expect(entry?.expected.communities?.modularity).toBeCloseTo(2 * (clique / edges - 0.25), 12);
  });
});
