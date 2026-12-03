import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import type { AuditEvent, AuditSink } from '@neburyx-kit/contracts';
import { AuditUnavailableError, auditChatModel, createCallRecorder, type AuditedModelHook } from '@neburyx-kit/llm-runtime';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runAgent, type ToolOffer, type ToolRequest } from './index.ts';
import { answerOffer, baseOptions, callingTools, controlOf, readOffer } from '../test-support/loop-fixtures.ts';

const SINK_FAILURE = new Error('store down');
const brokenOffer: ToolOffer = { name: 'broken_read', description: 'Reads and fails.', schema: z.object({}) };

function auditedModel(model: ReturnType<typeof fakeModel>, rejectFrom: number): { readonly model: ReturnType<typeof auditChatModel>; readonly seen: AuditEvent[] } {
  const seen: AuditEvent[] = [];
  const sink: AuditSink = { record: (event) => (seen.push(event), seen.length >= rejectFrom ? Promise.reject(SINK_FAILURE) : Promise.resolve()) };
  let counter = 0;
  const hook: AuditedModelHook = {
    recorder: createCallRecorder({ sink, now: () => '2026-01-02T03:04:05Z', newEventId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` }),
    context: () => ({ action: 'agent.turn', actorId: 'actor-1', traceId: 'trace-1' }),
    promptId: 'agent.turn',
    promptVersion: 1,
    modelRef: 'model-a',
  };
  return { model: auditChatModel(model, hook), seen };
}

describe('an agent turn on an audited chat model whose event cannot be stored', () => {
  it('rejects with the audit error and returns no answer, and the checked final tool is never reached', async () => {
    const dispatched: ToolRequest[] = [];
    const { model } = auditedModel(fakeModel().respondWithTools([{ name: 'answer', args: { text: 'one item' } }]).respond(new AIMessage('Done.')), 1);
    const outcome = await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: (request) => (dispatched.push(request), Promise.resolve('1 item')) }).then(
      (run) => run,
      (error: unknown) => error,
    );
    expect(outcome).toBeInstanceOf(AuditUnavailableError);
    expect(dispatched).toEqual([]);
  });

  it('throws the earlier dispatch error and no answer, and the sink has seen the lost event of the summary call', async () => {
    const CHARS_PER_READ = 70_000;
    const READS = 12;
    const failure = new Error('dispatch broke');
    const reads = [...Array.from({ length: READS }, () => 'read_items'), 'broken_read'];
    const { model, seen } = auditedModel(fakeModel().respond(callingTools(reads, 'big')).respond(new AIMessage('a summary')).respond(new AIMessage('Done.')), 2);
    const dispatch = (request: ToolRequest): Promise<string> => (request.name === 'broken_read' ? Promise.reject(failure) : Promise.resolve('x'.repeat(CHARS_PER_READ)));
    const outcome = await runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, brokenOffer, answerOffer], dispatch }).then(
      (run) => run,
      (error: unknown) => error,
    );
    expect(outcome).toBe(failure);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.eventId).toBe('00000000-0000-4000-8000-000000000002');
    expect(seen[1]?.detail).toMatchObject({ kind: 'model-call', record: { outcome: 'ok', usage: { state: 'unknown' } } });
  });

  it('returns the same result as the same turn on the bare model when the sink resolves, with one event for each model call', async () => {
    const script = () => fakeModel().respondWithTools([{ name: 'answer', args: { text: 'one item' } }]).respond(new AIMessage('Done.'));
    const turn = (model: ReturnType<typeof fakeModel> | ReturnType<typeof auditedModel>['model']) => runAgent({ ...baseOptions(controlOf()), model, tools: [readOffer, answerOffer], dispatch: () => Promise.resolve('Checked.') });
    const bare = await turn(script());
    const { model, seen } = auditedModel(script(), 99);
    const audited = await turn(model);
    const { assembled: auditedAssembled, ...auditedRest } = audited;
    const { assembled: bareAssembled, ...bareRest } = bare;
    expect(auditedRest).toEqual(bareRest);
    expect(auditedAssembled.length).toBe(bareAssembled.length);
    expect(audited.modelCalls).toBe(2);
    expect(seen).toHaveLength(audited.modelCalls);
  });
});
