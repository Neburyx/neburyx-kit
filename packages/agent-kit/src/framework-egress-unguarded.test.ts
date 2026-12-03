import { AIMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { runAgent } from './index.ts';
import { runNoTracingEgressTurn } from './testing/index.ts';
import { answerOffer, baseOptions, controlOf } from '../test-support/loop-fixtures.ts';

vi.mock('./framework-guard.ts', async (original) => ({ ...(await original<typeof import('./framework-guard.ts')>()), clearTracingVariables: () => undefined }));

describe('the same turn with the suppression removed (the guard\'s clear does nothing, at load and at the turn)', () => {
  it('sends a trace to a tracing service and logs the payload of the run, which is what the guarded turn asserts never happens', async () => {
    const seen = await runNoTracingEgressTurn({
      variables: { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'ls-test-key', LANGSMITH_ENDPOINT: 'https://tracing.example.test', LANGCHAIN_VERBOSE: 'true' },
      turn: () => runAgent({ ...baseOptions(controlOf()), model: fakeModel().respondWithTools([{ name: 'answer', args: { text: 'one item' } }]).respond(new AIMessage('Done.')), tools: [answerOffer], dispatch: () => Promise.resolve('Checked.') }),
    });
    expect(seen.requests.some((url) => url.includes('/runs'))).toBe(true);
    expect(seen.logged.join('\n')).toContain('Entering Chain run with input');
    expect(seen.logged.join('\n')).toContain('question');
  });
});
