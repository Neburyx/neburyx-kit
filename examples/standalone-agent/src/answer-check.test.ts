import { removalNoteOf } from '@neburyx-kit/grounded-answers';
import { describe, expect, it } from 'vitest';
import { ANSWER_TOOL, NOTHING_KEPT_REPLY, REFUSED_EVIDENCE_REPLY, createAnswer } from './answer.ts';
import { createEvidence } from './evidence.ts';
import { createHost } from './host.ts';
import { play } from './play.ts';
import { answer, elementCitation, search } from './script.ts';

const found = [search('alpha', 'red')];
const good = { text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] };

describe('an answer the check refuses', () => {
  it.each([
    ['cites no key', { text: 'The thing item-1 has alpha red.', citations: [] }, 'it cites nothing'],
    ['cites an element the host never sent', { text: 'The thing item-3 has alpha blue.', citations: [elementCitation('item-3')] }, 'cites a key that was not sent'],
    ['names a thing the host never sent', { text: 'The thing item-9 has alpha red.', citations: [elementCitation('item-1')] }, 'holds a name, an identifier or a quoted text that the text sent does not hold'],
  ])('removes a sentence that %s, tells the model why and holds nothing', async (_name, sentence, reason) => {
    const { run, host, replies } = await play([found, [answer([sentence])]]);
    expect(host.answer.value()).toBeUndefined();
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain(sentence.text);
    expect(replies[0]).not.toBe(NOTHING_KEPT_REPLY);
    expect(replies[0]).toContain(reason);
    expect(run.end).toBe('no-tool-call');
  });

  it('keeps nothing when every sentence is removed, even with several sentences', async () => {
    const { host, replies } = await play([found, [answer([{ text: 'One.', citations: [] }, { text: 'Two.', citations: [] }])]]);
    expect(host.answer.value()).toBeUndefined();
    expect(replies).toHaveLength(1);
  });

  it('accepts a corrected answer after a refusal and ends answered', async () => {
    const { run, host, replies } = await play([found, [answer([{ text: 'The thing item-1 has alpha red.', citations: [] }])], [answer([good])]]);
    expect(replies[0]).toContain('The thing item-1 has alpha red.');
    expect(run.end).toBe('answered');
    expect(host.answer.value()?.sentences).toEqual([{ text: good.text, cites: ['n1'] }]);
  });

  it('writes the engine note for the removed sentences as the model reads it', async () => {
    const { host, replies } = await play([found, [answer([{ text: 'The thing item-1 has alpha red.', citations: [] }])]]);
    expect(host.answer.value()).toBeUndefined();
    expect(replies[0]).toBe(removalNoteOf([{ text: 'The thing item-1 has alpha red.', reason: 'citation' }]));
  });

  it('refuses with a fixed reply and holds nothing when the evidence cannot be checked', async () => {
    const evidence = createEvidence();
    const broken = { ...evidence, evidence: () => ({ text: 'x', elements: [{ key: 'n1', line: 'a', ref: { sourceId: 's', entityType: 'thing', stableId: 'a' }, type: 'thing', names: ['a'] }, { key: 'n1', line: 'b', ref: { sourceId: 's', entityType: 'thing', stableId: 'b' }, type: 'thing', names: ['b'] }] }) };
    const checked = createAnswer(broken);
    const control = { stop: false, calls: 0, extra: 0, answerOnly: false, answered: false };
    const reply = await checked.handle({ callId: 'c', name: ANSWER_TOOL, args: { sentences: [good] } }, control);
    expect(reply).toBe(REFUSED_EVIDENCE_REPLY);
    expect(checked.value()).toBeUndefined();
    expect(control.answered).toBe(false);
  });
});

describe('an answer for a search that found nothing', () => {
  it('is accepted when it cites the coverage key the host recorded for the empty result', async () => {
    const { run, host } = await play([[search('alpha', 'green')], [answer([{ text: 'The search found no entity.', citations: [{ kind: 'coverage', key: 'c1' }] }])]]);
    expect(run.end).toBe('answered');
    expect(host.answer.value()?.sentences).toEqual([{ text: 'The search found no entity.', cites: ['c1'] }]);
  });
});
