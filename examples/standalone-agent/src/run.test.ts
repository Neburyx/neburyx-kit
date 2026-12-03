import { runAgent, type AgentRun } from '@neburyx-kit/agent-kit';
import { describe, expect, it } from 'vitest';
import { createHost, fixtureReader } from './host.ts';
import { answer, elementCitation, scriptedModel, search, type Script } from './script.ts';

async function play(script: Script, host = createHost()): Promise<{ readonly run: AgentRun; readonly host: ReturnType<typeof createHost> }> {
  const control = { stop: false, calls: 0, extra: 0, answerOnly: false, answered: false };
  const run = await runAgent({ model: scriptedModel(script), system: 'Answer only from what you read.', user: 'Which things are red?', tools: host.offers(), dispatch: host.run, control, maxCalls: 6, finalTool: 'answer', signal: new AbortController().signal });
  return { run, host };
}

describe('a first cited search', () => {
  it('searches, reads the lines and answers with a citation the check accepts', async () => {
    const reader = fixtureReader();
    const host = createHost({ reader });
    const { run } = await play([[search('alpha', 'red')], [answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }])]], host);
    expect(run.end).toBe('answered');
    expect(reader.log).toHaveLength(1);
    const [request] = reader.log;
    expect(request?.operation).toBe('search_entities');
    expect(request?.version).toBe('1.0.0');
    expect(request?.parameters).toEqual({ property: 'alpha', value: 'red' });
    expect(host.answer.value()?.sentences).toEqual([{ text: 'The thing item-1 has alpha red.', cites: ['n1'] }]);
  });

  it('keeps as evidence exactly the text rendered to the model, with one keyed element line per node', async () => {
    const { host } = await play([[search('alpha', 'red')], [answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }])]]);
    const evidence = host.evidence.evidence();
    expect(evidence.text).toBe('n1 thing item-1 alpha=red beta=north\nn2 thing item-2 alpha=red beta=south');
    expect(evidence.elements.map((element) => element.key)).toEqual(['n1', 'n2']);
  });
});
