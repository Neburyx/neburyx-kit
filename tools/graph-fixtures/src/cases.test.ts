import { parseProjection, type ElementRef, type Projection, type ProjectionEdge, type PropertyValue } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { caseNamed, clone, PINNED_SEEDS, projectionValidator } from './testing/support.ts';

const validate = projectionValidator();
const codesOf = (projection: unknown): string[] => {
  const parsed = parseProjection(projection);
  return parsed.ok ? [] : parsed.issues.map((issue) => issue.code);
};
const key = (ref: ElementRef): string => `${ref.entityType}/${ref.stableId}`;
const valueOf = (values: readonly PropertyValue[], name: string): PropertyValue | undefined => values.find((value) => value.key === name);

describe.each(PINNED_SEEDS)('seed %i · shared identifiers', (seed) => {
  const entry = caseNamed(seed, 'shared-identifiers');

  it('has the groups its expected answer names, found again by reading the projection', () => {
    const markerOf = new Map<string, string[]>();
    for (const edge of entry.projection.edges) markerOf.set(key(edge.to), [...(markerOf.get(key(edge.to)) ?? []), edge.from.stableId]);
    const byNode = [...markerOf.values()].filter((actors) => actors.length > 1).map((actors) => [...actors].sort());
    expect(byNode).toEqual(entry.expected.sharedByNode?.map((group) => [...group.actors].sort()));

    const textOf = new Map(entry.projection.nodes.map((node) => [key(node.ref), valueOf(node.values, 'value')]));
    const actorsByText = new Map<string, Set<string>>();
    const markersByText = new Map<string, Set<string>>();
    for (const edge of entry.projection.edges) {
      const value = textOf.get(key(edge.to));
      if (value?.state !== 'present') continue;
      actorsByText.set(value.text, new Set([...(actorsByText.get(value.text) ?? []), edge.from.stableId]));
      markersByText.set(value.text, new Set([...(markersByText.get(value.text) ?? []), edge.to.stableId]));
    }
    const byValue = [...actorsByText.entries()].filter(([text]) => (markersByText.get(text)?.size ?? 0) > 1).map(([, actors]) => [...actors].sort());
    expect(byValue).toEqual(entry.expected.sharedByValue?.map((group) => [...group.actors].sort()));
  });

  it('has a lone actor that shares nothing', () => {
    const actors = entry.projection.nodes.filter((node) => node.role === 'actor').length;
    const grouped = (entry.expected.sharedByNode ?? []).concat(entry.expected.sharedByValue ?? []).reduce((total, group) => total + group.actors.length, 0);
    expect(actors).toBe(grouped + 1);
  });
});

describe.each(PINNED_SEEDS)('seed %i · intermediaries', (seed) => {
  const complete = caseNamed(seed, 'intermediary-complete');
  const reasons = { 'intermediary-leg-missing': 'leg-missing', 'intermediary-leg-masked': 'leg-masked', 'intermediary-leg-unauthorized': 'leg-unauthorized', 'intermediary-page-partial': 'page-partial' } as const;

  it('projects the complete case to one via link with three references', () => {
    const { edges, nodes, incompleteLinks } = complete.projection;
    expect(edges).toHaveLength(1);
    expect(incompleteLinks).toEqual([]);
    const [edge] = edges;
    if (edge === undefined || edge.ref.form !== 'via') throw new Error('expected a via edge');
    const { intermediary, firstLeg, secondLeg } = edge.ref;
    expect([intermediary.entityType, firstLeg.type, secondLeg.type]).toEqual(['Relay', 'FEEDS', 'DRAINS']);
    expect(firstLeg.to).toBe(intermediary.entityType);
    expect(secondLeg.from).toBe(intermediary.entityType);
    expect(firstLeg.stableId).not.toBe(secondLeg.stableId);
    expect(edge.role).toBe('value-link');
    expect(edge.direction).toBe('directed');
    expect(edge.observedAt).toMatch(/Z$/);
    expect(edge.amount?.unit).toBe('XU');
    const listed = nodes.map((node) => key(node.ref));
    expect(listed).toContain(key(edge.from));
    expect(listed).toContain(key(edge.to));
    expect(listed.some((name) => name.startsWith('Relay/'))).toBe(false);
    expect(complete.expected).toMatchObject({ completeLinks: 1, referencesPerLink: 3, skipped: { total: 0 } });
  });

  it.each(['intermediary-complete', 'intermediary-leg-missing', 'intermediary-leg-masked', 'intermediary-leg-unauthorized', 'intermediary-page-partial', 'intermediary-combined'])('has an expected answer for %s that equals an independent read of its projection', (name) => {
    const { projection, expected } = caseNamed(seed, name);
    const via = projection.edges.flatMap((edge) => (edge.ref.form === 'via' ? [edge.ref] : []));
    expect(expected.completeLinks).toBe(via.length);
    expect(expected.skipped?.total).toBe(projection.incompleteLinks.length);
    for (const ref of via) expect([ref.intermediary, ref.firstLeg, ref.secondLeg]).toHaveLength(expected.referencesPerLink ?? -1);
    const reasons = projection.incompleteLinks.flatMap((link) => link.reasons);
    for (const [reason, count] of Object.entries(expected.skipped?.byReason ?? {})) expect(reasons.filter((r) => r === reason)).toHaveLength(count);
  });

  it.each(Object.entries(reasons))('projects %s to an incomplete link and no via edge, counted as skipped', (name, reason) => {
    const entry = caseNamed(seed, name);
    expect(entry.projection.edges.filter((edge) => edge.ref.form === 'via')).toEqual([]);
    expect(entry.projection.incompleteLinks).toHaveLength(1);
    expect(entry.projection.incompleteLinks[0]?.reasons).toEqual([reason]);
    expect(entry.expected.skipped?.total).toBe(1);
    expect(entry.expected.skipped?.byReason[reason]).toBe(1);
    expect(entry.projection.coverage.notRetrieved).not.toEqual({ quality: 'exact', value: 0, scope: 'not-retrieved' });
  });

  it('has page coverage with a not-retrieved count that is not an exact zero in the page-partial case', () => {
    const entry = caseNamed(seed, 'intermediary-page-partial');
    expect(entry.projection.coverage.scope).toBe('page');
    expect(entry.projection.coverage.notRetrieved.quality).not.toBe('exact');
  });

  it('holds one complete link and four skipped intermediaries, one per reason, in the combined case', () => {
    const entry = caseNamed(seed, 'intermediary-combined');
    expect(parseProjection(entry.projection).ok).toBe(true);
    expect(entry.projection.edges.filter((edge) => edge.ref.form === 'via')).toHaveLength(1);
    expect(entry.projection.incompleteLinks.flatMap((link) => link.reasons).sort()).toEqual(['leg-masked', 'leg-missing', 'leg-unauthorized', 'page-partial']);
    expect(entry.expected).toMatchObject({ completeLinks: 1, skipped: { total: 4, byReason: { 'leg-missing': 1, 'leg-masked': 1, 'leg-unauthorized': 1, 'page-partial': 1 } } });
    expect(entry.projection.coverage.scope).toBe('page');
  });

  it('is refused when a via edge also appears as its legs', () => {
    const bad: Projection = clone(complete.projection);
    const [edge] = bad.edges;
    if (edge === undefined || edge.ref.form !== 'via') throw new Error('expected a via edge');
    const { firstLeg } = edge.ref;
    bad.edges.push({ ref: firstLeg, from: edge.from, to: edge.to, direction: 'directed', role: 'value-link' });
    expect(codesOf(bad)).toContain('leg-also-edge');
  });

  it('is refused when the intermediary is also listed as a node', () => {
    const bad: Projection = clone(complete.projection);
    const [edge] = bad.edges;
    if (edge === undefined || edge.ref.form !== 'via') throw new Error('expected a via edge');
    bad.nodes.push({ ref: edge.ref.intermediary, values: [] });
    expect(codesOf(bad)).toContain('intermediary-as-node');
  });

  it('is refused when an intermediary is both linked and incomplete', () => {
    const bad: Projection = clone(complete.projection);
    const [edge] = bad.edges;
    if (edge === undefined || edge.ref.form !== 'via') throw new Error('expected a via edge');
    bad.incompleteLinks.push({ intermediary: edge.ref.intermediary, reasons: ['leg-missing'] });
    expect(codesOf(bad)).toContain('incomplete-and-linked');
  });

  it('is refused when the two legs are the same relationship', () => {
    const bad: Projection = clone(complete.projection);
    const [edge] = bad.edges;
    if (edge === undefined || edge.ref.form !== 'via') throw new Error('expected a via edge');
    edge.ref = { ...edge.ref, secondLeg: edge.ref.firstLeg };
    expect(codesOf(bad)).toContain('repeated-leg');
  });
});

describe.each(PINNED_SEEDS)('seed %i · masked values', (seed) => {
  const entry = caseNamed(seed, 'masked-values');
  const everyValue = (): PropertyValue[] => [...entry.projection.nodes.flatMap((node) => node.values), ...entry.projection.edges.flatMap((edge) => edge.values ?? [])];

  it('carries no text on a masked or unavailable value and states how many of each it holds', () => {
    for (const value of everyValue()) if (value.state !== 'present') expect(Object.keys(value).sort()).toEqual(['key', 'state']);
    expect(everyValue().filter((value) => value.state === 'masked')).toHaveLength(entry.expected.valueCounts?.masked ?? -1);
    expect(everyValue().filter((value) => value.state === 'unavailable')).toHaveLength(entry.expected.valueCounts?.unavailable ?? -1);
    const holders = [...entry.projection.nodes.map((node) => node.values), ...entry.projection.edges.map((edge) => edge.values ?? [])];
    for (const value of everyValue().filter((candidate) => candidate.state !== 'present')) {
      const presentElsewhere = holders.some((values) => !values.includes(value) && values.some((other) => other.key === value.key && other.state === 'present'));
      expect(presentElsewhere, value.key).toBe(true);
    }
  });

  it('groups only the actors that share a present value, and counts the skipped identifier values', () => {
    const identifiers = entry.projection.nodes.filter((node) => node.role === 'identifier');
    const states = identifiers.map((node) => valueOf(node.values, 'value')?.state);
    expect(states.filter((state) => state === 'masked')).toHaveLength(entry.expected.skippedValues?.masked ?? -1);
    expect(states.filter((state) => state === 'unavailable')).toHaveLength(entry.expected.skippedValues?.unavailable ?? -1);
    const present = identifiers.flatMap((node) => { const value = valueOf(node.values, 'value'); return value?.state === 'present' ? [value.text] : []; });
    const shared = new Set(present.filter((text, index) => present.indexOf(text) !== index));
    expect(shared.size).toBe(entry.expected.sharedByValue?.length);
    expect(entry.expected.sharedByNode).toBeUndefined();

    const textOf = new Map(identifiers.map((node) => [node.ref.stableId, valueOf(node.values, 'value')]));
    const actorsByText = new Map<string, string[]>();
    for (const edge of entry.projection.edges.filter((candidate) => candidate.ref.form === 'stored' && candidate.ref.type === 'HAS_MARKER')) {
      const value = textOf.get(edge.to.stableId);
      if (value?.state === 'present') actorsByText.set(value.text, [...(actorsByText.get(value.text) ?? []), edge.from.stableId]);
    }
    const groups = [...actorsByText.values()].filter((actors) => actors.length > 1).map((actors) => [...actors].sort());
    expect(groups).toEqual(entry.expected.sharedByValue?.map((group) => [...group.actors].sort()));
    const grouped = new Set(groups.flat());
    for (const actor of ['p-001', 'p-002', 'p-003', 'p-004', 'p-005', 'p-006']) expect(grouped.has(actor), actor).toBe(false);
  });

  it('is refused by the contract and the schema when a masked value carries text', () => {
    const bad: Projection = clone(entry.projection);
    const node = bad.nodes.find((candidate) => candidate.values.some((value) => value.state === 'masked'));
    if (node === undefined) throw new Error('no masked value');
    node.values = node.values.map((value) => (value.state === 'masked' ? { ...value, text: 'leaked' } : value)) as PropertyValue[];
    expect(parseProjection(bad).ok).toBe(false);
    expect(validate(bad)).toBe(false);
  });
});

describe.each(PINNED_SEEDS)('seed %i · the remaining fields', (seed) => {
  const { projection, expected } = caseNamed(seed, 'fields');

  it('holds a derived edge with a supporting stored reference', () => {
    const derived = projection.edges.find((edge) => edge.ref.form === 'derived');
    expect(derived?.ref).toMatchObject({ form: 'derived', ruleVersion: 1 });
    expect(derived?.ref.form === 'derived' ? derived.ref.supporting?.[0]?.form : undefined).toBe('stored');
  });

  it('holds an undirected edge and two parallel stored edges with distinct references', () => {
    expect(projection.edges.some((edge) => edge.direction === 'undirected')).toBe(true);
    const stored = projection.edges.filter((edge): edge is ProjectionEdge => edge.ref.form === 'stored');
    const pairs = new Map<string, string[]>();
    for (const edge of stored) pairs.set(`${key(edge.from)}>${key(edge.to)}`, [...(pairs.get(`${key(edge.from)}>${key(edge.to)}`) ?? []), JSON.stringify(edge.ref)]);
    const parallel = [...pairs.values()].filter((refs) => refs.length === 2);
    expect(parallel).toHaveLength(1);
    expect(new Set(parallel[0]).size).toBe(2);
  });

  it('holds an edge valid from before to after and an aggregate observed first before last', () => {
    expect(projection.edges.some((edge) => edge.validFrom !== undefined && edge.validTo !== undefined && edge.validFrom < edge.validTo)).toBe(true);
    expect(projection.edges.some((edge) => 'observedFirst' in edge && edge.observedFirst !== undefined && edge.observedLast !== undefined && edge.observedFirst < edge.observedLast)).toBe(true);
  });

  it('names the one unmapped node', () => {
    expect(projection.nodes.filter((node) => node.role === undefined)).toHaveLength(1);
    expect(expected.unmappedNodes).toHaveLength(1);
  });
});

describe.each(PINNED_SEEDS)('seed %i · aggregates', (seed) => {
  const entry = caseNamed(seed, 'aggregates');
  const aggregates = (projection: Projection) => projection.edges.filter((edge): edge is Extract<ProjectionEdge, { memberData: unknown }> => 'memberData' in edge);

  it('holds the five aggregate edges its expected answer lists, kept as aggregates with the member data it says', () => {
    const found = aggregates(entry.projection);
    expect(found.map((edge) => edge.memberData)).toEqual(['complete', 'partial', 'none', 'none', 'none']);
    expect(found.map((edge) => edge.memberCount.quality)).toEqual(['exact', 'exact', 'estimated', 'unknown', 'exact']);
    expect(found.every((edge) => edge.memberCount.scope === 'members')).toBe(true);
    expect(found.map((edge) => edge.memberCount)).toEqual(entry.expected.aggregates?.map((row) => row.memberCount));
    expect(found.map((edge) => edge.members?.length ?? 0)).toEqual(entry.expected.aggregates?.map((row) => row.listed));
    const estimated = found[2]?.memberCount;
    expect(estimated?.quality === 'estimated' && estimated.observedAt).toMatch(/Z$/);
    const complete = found[0];
    expect(complete?.memberCount.quality === 'exact' && complete.memberCount.value).toBe(complete?.members?.length);
    expect(new Set(complete?.members?.map((member) => member.ref.stableId)).size).toBe(complete?.members?.length);
  });

  it('keeps the retrieved count from being exact when a member count is estimated or unknown', () => {
    expect(entry.projection.coverage.retrieved.quality).toBe('unknown');
  });

  it('is refused when partial lists as many members as an exact count', () => {
    const bad: Projection = clone(entry.projection);
    const partial = aggregates(bad)[1];
    if (partial === undefined || partial.memberCount.quality !== 'exact') throw new Error('expected an exact partial edge');
    partial.members = Array.from({ length: partial.memberCount.value }, (_, index) => ({ ref: { form: 'stored', sourceId: 'fixture-source', type: 'LINKED', from: 'Party', to: 'Party', stableId: `x-${index}` } }));
    expect(codesOf(bad)).toContain('partial-is-complete');
  });

  it('is refused when none lists members', () => {
    const bad: Projection = clone(entry.projection);
    const none = aggregates(bad)[2];
    if (none === undefined) throw new Error('expected a none edge');
    none.members = [{ ref: { form: 'stored', sourceId: 'fixture-source', type: 'LINKED', from: 'Party', to: 'Party', stableId: 'x-1' } }];
    expect(codesOf(bad)).toContain('members-with-none');
  });

  it('is refused when complete has a lower-bound count', () => {
    const bad: Projection = clone(entry.projection);
    const complete = aggregates(bad)[0];
    if (complete === undefined || complete.memberCount.quality !== 'exact') throw new Error('expected an exact complete edge');
    complete.memberCount = { quality: 'lowerBound', value: complete.memberCount.value, scope: 'members' };
    expect(codesOf(bad)).toContain('complete-count-mismatch');
  });

  it('is refused when a member count has a scope other than members', () => {
    const bad: Projection = clone(entry.projection);
    const first = aggregates(bad)[0];
    if (first === undefined) throw new Error('expected an aggregate edge');
    first.memberCount = { ...first.memberCount, scope: 'input' };
    expect(codesOf(bad)).toContain('member-count-scope-mismatch');
  });
});

describe.each(PINNED_SEEDS)('seed %i · the partial page', (seed) => {
  const { projection, expected } = caseNamed(seed, 'partial-page');

  it('has page coverage with an exact retrieved count, a lower-bound remainder and an uncounted number, as its expected answer says', () => {
    expect(projection.coverage.scope).toBe('page');
    expect(projection.coverage.retrieved).toEqual({ quality: 'exact', value: projection.edges.length, scope: 'page' });
    expect(projection.coverage.notRetrieved).toEqual({ quality: 'lowerBound', value: 5, scope: 'not-retrieved' });
    expect(projection.coverage.uncounted).toBe(2);
    expect(expected.coverage).toEqual(projection.coverage);
  });
});
