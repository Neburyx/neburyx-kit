import { describe, expect, it } from 'vitest';
import { runNoTracingEgressTurn } from '@neburyx-kit/agent-kit/testing';
import { runExample } from './report.ts';

describe('the example turn with the tracing variables set', () => {
  it('makes no request and logs no line', async () => {
    const record = await runNoTracingEgressTurn({
      variables: { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'test-value', LANGCHAIN_TRACING_V2: 'true', LANGCHAIN_VERBOSE: 'true' },
      turn: runExample,
    });
    expect(record.result).toContain('end: answered');
    expect(record.requests).toEqual([]);
    expect(record.logged).toEqual([]);
  });
});
