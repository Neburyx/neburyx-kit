import type { ElementRef, ProjectionEdge, ToolResult } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { createEvidence } from './evidence.ts';
import { SOURCE_ID, refOf } from './fixture.ts';

const end = (id: string): ElementRef => refOf(id);
const aggregate = (from: string, to: string): ProjectionEdge => ({ ref: { form: 'aggregate', sourceId: SOURCE_ID, type: 'relates', from: end(from), to: end(to) }, from: end(from), to: end(to), direction: 'directed', memberCount: { quality: 'exact', value: 1, scope: 'members' }, memberData: 'none' });
const via = (middle: string): ProjectionEdge => {
  const leg = (from: string, to: string) => ({ form: 'stored' as const, sourceId: SOURCE_ID, type: 'relates', from: 'thing', to: 'thing', stableId: `${from}-${to}` });
  return { ref: { form: 'via', sourceId: SOURCE_ID, intermediary: end(middle), firstLeg: leg('a', middle), secondLeg: leg(middle, 'b') }, from: end('a'), to: end('b'), direction: 'directed' };
};
const rendered = (edges: readonly ProjectionEdge[]): ToolResult => ({ status: 'ok', output: { edges: [...edges] }, citations: [] });

describe('the kept elements', () => {
  it('give distinct relationships of the aggregate and via forms distinct keys, and a repeat no new key', () => {
    const evidence = createEvidence();
    evidence.render(rendered([aggregate('a', 'b'), aggregate('c', 'd'), via('m'), via('n')]));
    expect(evidence.evidence().elements.map((element) => element.key)).toEqual(['r1', 'r2', 'r3', 'r4']);
    evidence.render(rendered([aggregate('c', 'd'), via('n')]));
    expect(evidence.evidence().elements).toHaveLength(4);
    expect(evidence.evidence().text.split('\n')).toHaveLength(4);
  });
});
