import { describe, expect, it, vi } from 'vitest';
import { ROLES, createRunner } from './host.ts';
import { buildProjection, findThings, THINGS } from './fixture.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ids = (values: unknown): string[] => (Array.isArray(values) ? values.map((value) => String((value as { stableId?: unknown }).stableId)) : []); // a reference of a finding payload

describe('the synthetic source', () => {
  it('holds items one value of which matches more than one page of the search', () => {
    expect(findThings('alpha', 'red')).toHaveLength(THINGS.filter((thing) => thing.alpha === 'red').length);
    expect(findThings('alpha', 'red').length).toBeGreaterThan(5);
    expect(findThings('gamma', 'red')).toEqual([]);
  });
});

describe('the answers the projection is known to give, held against the library', () => {
  const runner = createRunner();

  it('has the node group and the value group the notes state', async () => {
    const result = await runner.run({ algorithm: 'shared_identifiers', version: '1.0.0', settings: ROLES, projection: buildProjection() });
    expect(result.completion.status).toBe('complete');
    const groups = result.findings.map((finding) => ({ basis: finding.payload['basis'], identifiers: ids(finding.payload['identifiers']), actors: ids(finding.payload['actors']).sort() }));
    expect(groups).toEqual([
      { basis: 'node', identifiers: ['i1'], actors: ['a1', 'a2'] },
      { basis: 'value', identifiers: ['i2', 'i3'], actors: ['a3', 'a4'] },
    ]);
  });

  it('has one cycle of length 3, and two with the second ring', async () => {
    const one = await runner.run({ algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 4, increasingTime: false }, projection: buildProjection() });
    expect(one.findings).toHaveLength(1);
    expect(one.findings[0]?.payload['length']).toBe(3);
    const two = await runner.run({ algorithm: 'find_cycles', version: '1.0.0', settings: { maxLength: 4, increasingTime: false }, projection: buildProjection({ secondRing: true }) });
    expect(two.findings).toHaveLength(2);
  });

  it('has a fan-in of three at h1 and value passed on by a2 and a3', async () => {
    const window = { windowStart: '2031-05-01T10:00:00Z', windowEnd: '2031-05-01T10:10:00Z' };
    const fan = await runner.run({ algorithm: 'fan_in_out_windowed', version: '1.0.0', settings: { ...window, minLinks: 2, direction: 'both', linkRole: 'transfer' }, projection: buildProjection() });
    expect(fan.findings.map((finding) => ({ node: ids([finding.payload['node']])[0], direction: finding.payload['direction'] }))).toEqual([{ node: 'h1', direction: 'in' }]);
    const moved = await runner.run({ algorithm: 'rapid_movement', version: '1.0.0', settings: { ...window, maxDelaySeconds: 120, linkRole: 'transfer' }, projection: buildProjection() });
    expect(moved.findings.map((finding) => ids([finding.payload['node']])[0]).sort()).toEqual(['a2', 'a3']);
  });

  it('ranks the best connected nodes by degree, three links each for the ring actors and the hub', async () => {
    const result = await runner.run({ algorithm: 'degree_centrality', version: '1.0.0', settings: { top: 4 }, projection: buildProjection() });
    const ranking = result.findings[0]?.payload['ranking'];
    expect(Array.isArray(ranking) ? ranking.map((row: { node: unknown }) => ids([row.node])[0]).sort() : []).toEqual(['a1', 'a2', 'a3', 'h1']);
  });

  it('has two communities of five that keep the ring with its identifiers apart from the hub with its senders', async () => {
    const result = await runner.run({ algorithm: 'louvain_communities', version: '1.0.0', settings: { seed: 0 }, projection: buildProjection() });
    const summary = result.findings.find((finding) => finding.payload['measure'] === 'louvain');
    expect(summary?.payload['communities']).toBe(2);
    const groups = result.findings.filter((finding) => finding.payload['members'] !== undefined).map((finding) => ids(finding.payload['members']).sort());
    expect(groups.sort()).toEqual([['a1', 'a2', 'a3', 'i1', 'i2'], ['a4', 'a5', 'a6', 'h1', 'i3']]);
  });
});
