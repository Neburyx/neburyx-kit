import { AIMessage } from '@langchain/core/messages';
import type { ToolResult } from '@neburyx-kit/contracts';
import { generateScreeningSet } from '@neburyx-kit/screening/testing';
import { describe, expect, it } from 'vitest';
import { UNKNOWN_TOOL_TEXT, createScreenListTool, createToolSet, runAgent } from './index.ts';
import { answerOffer, baseOptions, controlOf, recordedModel } from '../test-support/loop-fixtures.ts';
import { fixtureTool } from '../test-support/tool-fixtures.ts';

const { list } = generateScreeningSet({ seed: 9, entries: 20, cases: 0 });
const target = list.entries[3]?.names[0] ?? '';
const WITHHELD = 'The screening ran. The host keeps its result.';

const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (item !== null && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item));

/** A test host: `screen_list` runs and the host keeps each result; the model reads a fixed text in its place and the normal text for any other tool. */
function withholdingHost(): { readonly set: ReturnType<typeof createToolSet>; readonly kept: ToolResult[] } {
  const kept: ToolResult[] = [];
  const set = createToolSet({
    render: (result) => (kept.some((recorded) => canonical(recorded) === canonical(result)) ? WITHHELD : JSON.stringify(result)),
    fallback: () => Promise.resolve('Checked.'),
  });
  set.addStarter(createScreenListTool({ lists: [list] }));
  set.addStarter(fixtureTool('read_items'));
  set.wrap('screen_list', async (args, control, inner) => {
    const result = await inner(args, control);
    kept.push(result);
    return result;
  });
  return { set, kept };
}

describe('a host that withholds the screening result from the model', () => {
  it('runs the tool, keeps the whole result and shows the model only the fixed text, while another tool result reaches it', async () => {
    const { set, kept } = withholdingHost();
    const { model, sent } = recordedModel([
      new AIMessage({ content: '', tool_calls: [{ name: 'screen_list', args: { names: [target] }, id: 'c1' }, { name: 'read_items', args: { item: 'a' }, id: 'c2' }] }),
      new AIMessage('Done.'),
    ]);
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect(kept).toHaveLength(1);
    const result = kept[0];
    expect(result?.status).toBe('ok');
    expect(result?.status === 'ok' && (result.output['matches'] as { entryId: string }[]).map((match) => match.entryId)).toEqual([list.entries[3]?.entryId]);
    const read = (sent[1]?.results ?? []).join('\n');
    expect(read).toContain(WITHHELD);
    expect(read).toContain('found');
    for (const leak of [target.split(' ')[0] ?? '', list.listId, list.version, 'Generated for tests', '"score"', 'entry-0']) expect(read, leak).not.toContain(leak);
  });

  it('fails if the fixed text is not what the model read: a host whose render does not match shows the result', async () => {
    const set = createToolSet({ render: (result) => JSON.stringify(result), fallback: () => Promise.resolve('Checked.') });
    set.addStarter(createScreenListTool({ lists: [list] }));
    const { model, sent } = recordedModel([new AIMessage({ content: '', tool_calls: [{ name: 'screen_list', args: { names: [target] }, id: 'c1' }] }), new AIMessage('Done.')]);
    await runAgent({ ...baseOptions(controlOf()), model, tools: [...set.offers(), answerOffer], dispatch: set.dispatch });
    expect((sent[1]?.results ?? []).join('\n')).toContain(list.listId);
    expect((sent[1]?.results ?? []).join('\n')).not.toContain(WITHHELD);
  });
});

describe('a host that loads no list', () => {
  it('drops the tool: it is not offered and a request for it is answered as not available', async () => {
    const set = createToolSet();
    set.addStarter(createScreenListTool({ lists: [] }));
    expect(set.drop('screen_list').ok).toBe(true);
    expect(set.offers()).toEqual([]);
    expect(await set.dispatch({ callId: 'c1', name: 'screen_list', args: { names: ['A'] } }, controlOf())).toBe(UNKNOWN_TOOL_TEXT);
  });
});
