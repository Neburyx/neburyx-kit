import { SEARCH_ENTITIES, createSearchEntitiesSpec, createToolSet, type ToolImplementation } from '@neburyx-kit/agent-kit';
import { searchEntitiesContractCases, toolContractFailures } from '@neburyx-kit/agent-kit/testing';
import { parseToolDescriptor } from '@neburyx-kit/contracts';
import { describe, expect, it } from 'vitest';
import { ORDERED_SEARCH_VERSION, LIST_RELATIONSHIPS_CASES, createOrderedSearchSpec } from './extension.ts';
import { SEARCHABLE, relationshipRef } from './fixture.ts';
import { MAX_PAGES, PAGE_SIZE, createHost } from './host.ts';
import { createListRelationshipsSpec, LIST_RELATIONSHIPS } from './operations.ts';
import { play } from './play.ts';
import { answer, elementCitation, search } from './script.ts';

const toolOf = (tool: ToolImplementation | undefined): ToolImplementation => {
  if (tool === undefined) throw new Error('the tool was not built');
  return tool;
};
const ordered = (host = createHost()) => toolOf(host.dispatch.tool(createOrderedSearchSpec(host.evidence.recordCoverage)));
const descriptorOf = (tool: ToolImplementation) => {
  const parsed = parseToolDescriptor(tool.descriptor);
  if (!parsed.ok) throw new Error('not a descriptor');
  return parsed.value;
};
const idsOf = (host: ReturnType<typeof createHost>) => host.evidence.evidence().elements.map((element) => element.ref).flatMap((ref) => ('stableId' in ref ? [ref.stableId] : []));

describe('the replaced starter tool', () => {
  it('passes the contract cases of the tool it replaces, built from the same list', async () => {
    expect(await toolContractFailures(ordered(), searchEntitiesContractCases([...SEARCHABLE]))).toEqual([]);
  });

  it('is called by the loop in place of the starter and gives its nodes in its own order', async () => {
    const host = createHost();
    expect(host.tools.replace(SEARCH_ENTITIES, ordered(host))).toEqual({ ok: true });
    const { run } = await play([[search('alpha', 'red')]], { host });
    expect(run.called.map((call) => call.name)).toEqual([SEARCH_ENTITIES]);
    expect(idsOf(host)).toEqual(['item-2', 'item-1']);
  });

  it('leaves the starter in place when the host replaces it with a version that goes down, a changed schema or another name', async () => {
    const host = createHost();
    const base = ordered(host);
    const description = descriptorOf(base);
    const changed = { ...description, inputSchema: { ...description.inputSchema, properties: { property: { type: 'string', enum: ['alpha'] }, value: { type: 'string', minLength: 1 }, continuation: { type: 'string', minLength: 1 } } } };
    const attempts: readonly (readonly [string, ToolImplementation, string[]])[] = [
      ['a lower version', { ...base, descriptor: { ...description, version: '0.9.0' } }, ['version-lowered']],
      ['a changed schema', { ...base, descriptor: changed }, ['schema-changed', 'major-required']],
      ['another name', { ...base, descriptor: { ...description, name: 'search_things' } }, ['name-changed']],
    ];
    for (const [, tool, codes] of attempts) {
      const result = host.tools.replace(SEARCH_ENTITIES, tool);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(codes));
    }
    await play([[search('alpha', 'red')]], { host });
    expect(idsOf(host)).toEqual(['item-1', 'item-2']);
  });

  it('has a version that does not go down', () => {
    expect(descriptorOf(ordered()).version).toBe(ORDERED_SEARCH_VERSION);
  });
});

describe('the host tool that is added', () => {
  const listTool = (host = createHost()) => toolOf(host.dispatch.tool(createListRelationshipsSpec({ recordCoverage: host.evidence.recordCoverage })));

  it('passes its own contract cases', async () => {
    expect(await toolContractFailures(listTool(), LIST_RELATIONSHIPS_CASES)).toEqual([]);
  });

  it('is called by the loop and its read is cited by the relationship it returned', async () => {
    const { run, host } = await play([[{ name: LIST_RELATIONSHIPS, args: { entity: { sourceId: 'example-source', entityType: 'thing', stableId: 'item-1' } } }], [answer([{ text: 'The relationship relates goes from item-1 to item-2.', citations: [{ kind: 'element', ref: relationshipRef() }] }])]]);
    expect(run.end).toBe('answered');
    expect(host.answer.value()?.sentences).toEqual([{ text: 'The relationship relates goes from item-1 to item-2.', cites: ['r1'] }]);
  });

  it('leaves the starter out when the host adds a tool of the same name', async () => {
    const host = createHost();
    const set = createToolSet();
    set.addHost(ordered(host));
    set.addStarter(toolOf(host.dispatch.tool(createSearchEntitiesSpec({ searchable: SEARCHABLE, recordCoverage: host.evidence.recordCoverage, pageSize: PAGE_SIZE, maxPages: MAX_PAGES }))));
    expect(set.offers().map((offer) => offer.name)).toEqual([SEARCH_ENTITIES]);
    const text = await set.dispatch({ callId: 'c', name: SEARCH_ENTITIES, args: { property: 'alpha', value: 'red' } }, { stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });
    expect(text.indexOf('item-2')).toBeLessThan(text.indexOf('item-1'));
  });
});

describe('both extensions in one turn', () => {
  it('answers with citations of the replaced tool and the added tool', async () => {
    const host = createHost();
    host.tools.replace(SEARCH_ENTITIES, ordered(host));
    const { run } = await play(
      [
        [search('alpha', 'red')],
        [{ name: LIST_RELATIONSHIPS, args: { entity: { sourceId: 'example-source', entityType: 'thing', stableId: 'item-1' } } }],
        [answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }, { text: 'The relationship relates goes from item-1 to item-2.', citations: [{ kind: 'element', ref: relationshipRef() }] }])],
      ],
      { host },
    );
    expect(run.end).toBe('answered');
    const cites = host.answer.value()?.sentences.map((sentence) => sentence.cites);
    expect(cites).toHaveLength(2);
    expect(cites?.flat().some((key) => key.startsWith('n'))).toBe(true);
    expect(cites?.flat().some((key) => key.startsWith('r'))).toBe(true);
  });
});
