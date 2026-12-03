import { describe, expect, it } from 'vitest';
import { createHost, fixtureReader } from './host.ts';
import { play } from './play.ts';
import { refOf } from './fixture.ts';
import { answer, elementCitation, search } from './script.ts';

describe('a first cited search', () => {
  it('searches, reads the lines and answers with a citation the check accepts', async () => {
    const reader = fixtureReader();
    const host = createHost({ reader });
    const { run } = await play([[search('alpha', 'red')], [answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }])]], { host });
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

describe('evidence across several tool calls', () => {
  const sentence = { text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] };

  it('answers after two searches that return the same node, keeping one line for it', async () => {
    const { run, host } = await play([[search('alpha', 'red')], [search('beta', 'north')], [answer([sentence])]]);
    expect(run.end).toBe('answered');
    const evidence = host.evidence.evidence();
    expect(evidence.elements.map((element) => element.key)).toEqual(['n1', 'n2', 'n3']);
    expect(evidence.text.split('\n').filter((line) => line.includes('item-1'))).toHaveLength(1);
  });

  it('answers after a search and a read by reference of an entity already sent', async () => {
    const { run, host } = await play([[search('alpha', 'red')], [{ name: 'get_elements', args: { entities: [refOf('item-1')] } }], [answer([sentence])]]);
    expect(run.end).toBe('answered');
    expect(host.evidence.evidence().elements).toHaveLength(2);
  });

  it('shows the read and coverage lines of a read by reference, accepts a citation of the read key and keeps exactly the text it rendered', async () => {
    const rendered: string[] = [];
    const host = createHost();
    const render = host.evidence.render;
    host.evidence.render = (result) => {
      const text = render(result);
      rendered.push(text);
      return text;
    };
    const { run } = await play([[{ name: 'get_elements', args: { entities: [refOf('item-1')] } }], [answer([{ text: 'A read returned 1 elements.', citations: [{ kind: 'read', key: 's1' }] }])]], { host });
    expect(rendered.join('\n')).toContain('s1 A read returned 1 elements.');
    expect(run.end).toBe('answered');
    const shown = new Set(rendered.flatMap((text) => text.split('\n').filter((line) => line !== '' && !line.startsWith('status '))));
    expect(new Set(host.evidence.evidence().text.split('\n'))).toEqual(shown);
    expect(host.evidence.evidence().text).toContain('c1 Coverage: retrieved exact 0, not retrieved exact 0, uncounted 0.');
  });
});
