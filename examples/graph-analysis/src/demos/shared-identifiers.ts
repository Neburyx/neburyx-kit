import { generate } from '@neburyx-kit/graph-fixtures';
import type { Demo } from '../outcome.ts';
import { edgesBetween, listOf, sorted, stableIds } from '../refs.ts';

export const SHARED_SETTINGS = { actorRole: 'actor', identifierRole: 'identifier', valueKey: 'value' } as const;

export const sharedIdentifiersDemo: Demo = {
  name: 'shared-identifiers',
  run: async (runner, seed) => {
    const fixture = generate(seed).cases.find((entry) => entry.name === 'shared-identifiers');
    if (fixture === undefined) throw new Error('the generator has no shared-identifiers case');
    const request = { algorithm: 'shared_identifiers', version: '1.0.0', settings: SHARED_SETTINGS, projection: fixture.projection };
    const result = await runner.run(request);
    const groups = result.findings.map((finding) => ({
      basis: finding.payload['basis'],
      identifiers: stableIds(listOf(finding.payload, 'identifiers')),
      actors: sorted(stableIds(listOf(finding.payload, 'actors'))),
      evidence: sorted(stableIds(finding.evidence)),
    }));
    const expected = (basis: 'node' | 'value') => (basis === 'node' ? fixture.expected.sharedByNode : fixture.expected.sharedByValue) ?? [];
    const asked = (basis: 'node' | 'value') => expected(basis).map((group) => ({ identifiers: [...group.identifier], actors: sorted(group.actors) }));
    const found = (basis: 'node' | 'value') => groups.filter((group) => group.basis === basis).map((group) => ({ identifiers: group.identifiers, actors: group.actors }));
    const answers = [...expected('node'), ...expected('value')];
    const evidenceOk = answers.length === groups.length && answers.every((group, index) => JSON.stringify(groups[index]?.evidence) === JSON.stringify(edgesBetween(fixture.projection, [...group.actors], [...group.identifier])));
    const known = [...expected('node').map((group) => `node group: identifier ${group.identifier.join(', ')} shared by actors ${sorted(group.actors).join(', ')}`), ...expected('value').map((group) => `value group: identifiers ${group.identifier.join(', ')} hold one value, shared by actors ${sorted(group.actors).join(', ')}`), 'each group cites the edges that join its actors to its identifier nodes', `completion: complete`];
    const checks = [
      { label: 'the node groups are the case\'s node groups', ok: JSON.stringify(found('node')) === JSON.stringify(asked('node')) },
      { label: 'the value groups are the case\'s value groups', ok: JSON.stringify(found('value')) === JSON.stringify(asked('value')) },
      { label: 'each group cites the edges between its actors and its identifier nodes', ok: evidenceOk },
      { label: 'the run is complete', ok: result.completion.status === 'complete' },
    ];
    return { outcomes: [{ title: `Shared identifiers (seed ${seed})`, request, result, known, checks }], notes: [] };
  },
};
