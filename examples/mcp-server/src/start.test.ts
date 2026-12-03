import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { runNoTracingEgressTurn } from '@neburyx-kit/agent-kit/testing';
import { initialize, request, send } from './client.ts';
import { createHost } from './host.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ENTRY = fileURLToPath(new URL('./main.ts', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const MINIMAL = { PATH: process.env['PATH'] ?? '' };

interface Run {
  readonly lines: string[];
  readonly stderr: string;
  readonly code: number | null;
}

/** Starts the entry, writes the chunks in order (each after the previous one was written), closes its input and collects what it wrote. */
function run(chunks: readonly string[], env: Readonly<Record<string, string>> = MINIMAL, command: readonly string[] = [process.execPath, ENTRY], cwd?: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const [program, ...args] = command;
    if (program === undefined) throw new Error('no command');
    const child = spawn(program, args, { env, stdio: ['pipe', 'pipe', 'pipe'], ...(cwd === undefined ? {} : { cwd }) });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
    child.on('error', reject);
    child.on('close', (code) => resolve({ lines: stdout.split('\n').filter((line) => line !== ''), stderr, code }));
    for (const chunk of chunks) child.stdin.write(chunk);
    child.stdin.end();
  });
}

const line = (message: unknown) => `${JSON.stringify(message)}\n`;
const SESSION = [
  line({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
  line({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  line(request(2, 'tools/list')),
  line(request(3, 'tools/call', { name: 'search_entities', arguments: { property: 'alpha', value: 'red' } })),
  line(request(4, 'tools/call', { name: 'shared_identifiers', arguments: {} })),
];

const parse = (lines: readonly string[]) => lines.map((text) => JSON.parse(text) as { id: unknown; result?: Record<string, unknown>; error?: { code: number } }); // the lines are replies of the server // the shape of what the server wrote, checked by the assertions that follow

/** What a fresh function-level server answers to the same session, for comparison. */
async function expectedReplies() {
  const host = createHost();
  await initialize(host);
  const list = await send(host, request(2, 'tools/list'));
  const read = await send(host, request(3, 'tools/call', { name: 'search_entities', arguments: { property: 'alpha', value: 'red' } }));
  const shared = await send(host, request(4, 'tools/call', { name: 'shared_identifiers', arguments: {} }));
  return { list, read, shared };
}

describe('the entry as a process', () => {
  it('answers a session line by line and exits 0 when its input closes, writing protocol lines only', async () => {
    const outcome = await run(SESSION);
    expect(outcome.code).toBe(0);
    expect(outcome.stderr).toBe('');
    const replies = parse(outcome.lines);
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3, 4]);
    const expected = await expectedReplies();
    expect(replies[1]).toEqual(expected.list);
    expect((replies[1]?.result?.['tools'] as { name: string }[]).map((tool) => tool.name)).toEqual(['search_entities', 'shared_identifiers', 'find_cycles', 'flow_summary', 'rank_and_group']); // the shape of what the server wrote, checked by the assertions that follow
    expect(replies[2]).toEqual(expected.read);
    expect(replies[3]).toEqual(expected.shared);
    for (const reply of replies.slice(2)) expect(reply.result).toMatchObject({ isError: false });
  });

  it('answers a bad line in the middle with a parse error and goes on, and an over-long line with an invalid request and goes on', async () => {
    const outcome = await run([SESSION[0] ?? '', 'not json\n', 'x'.repeat(1_100_000), '\n', line(request(9, 'ping'))]);
    expect(outcome.code).toBe(0);
    const replies = parse(outcome.lines);
    expect(replies.map((reply) => reply.error?.code ?? 'ok')).toEqual(['ok', -32700, -32600, 'ok']);
    expect(replies[3]?.id).toBe(9);
  });

  it('frames two requests in one chunk and one request split across chunks, in order, and answers a last line with no newline', async () => {
    const split = line(request(4, 'ping'));
    const outcome = await run([SESSION[0] ?? '', line(request(2, 'ping')) + line(request(3, 'ping')), split.slice(0, 12), split.slice(12), JSON.stringify(request(5, 'ping'))]);
    expect(parse(outcome.lines).map((reply) => reply.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('writes the same protocol lines and nothing on standard error when the tracing variables are set in its environment', async () => {
    const outcome = await run(SESSION, { ...MINIMAL, LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'test-value', LANGCHAIN_TRACING_V2: 'true', LANGCHAIN_VERBOSE: 'true' });
    expect(outcome.code).toBe(0);
    expect(outcome.stderr).toBe('');
    expect(parse(outcome.lines).map((reply) => reply.id)).toEqual([1, 2, 3, 4]);
  });

  it('exits 0 with no output when started through the package script with its input closed', async () => {
    const outcome = await run([], { ...MINIMAL, HOME: process.env['HOME'] ?? '' }, ['pnpm', '--silent', '--filter', '@neburyx-kit/example-mcp-server', 'start'], PACKAGE);
    expect(outcome).toEqual({ lines: [], stderr: '', code: 0 });
  });
});

describe('a client that closes its end early', () => {
  it('ends quietly with exit code 0 and nothing on standard error', async () => {
    const outcome = await new Promise<{ stderr: string; code: number | null }>((resolve, reject) => {
      const child = spawn(process.execPath, [ENTRY], { env: MINIMAL, stdio: ['pipe', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
      child.on('error', reject);
      child.on('close', (code) => resolve({ stderr, code }));
      child.stdout.destroy();
      child.stdin.on('error', () => undefined);
      for (const text of SESSION) child.stdin.write(text);
      setTimeout(() => child.stdin.end(), 200);
    });
    expect(outcome).toEqual({ stderr: '', code: 0 });
  });
});

describe('the server turn with the tracing variables set', () => {
  it('makes no request and logs no line', async () => {
    const record = await runNoTracingEgressTurn({
      variables: { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'test-value', LANGCHAIN_TRACING_V2: 'true', LANGCHAIN_VERBOSE: 'true' },
      turn: async () => {
        const host = createHost();
        await initialize(host);
        return send(host, request(2, 'tools/call', { name: 'search_entities', arguments: { property: 'alpha', value: 'red' } }));
      },
    });
    expect(record.result?.result).toMatchObject({ isError: false });
    expect(record.requests).toEqual([]);
    expect(record.logged).toEqual([]);
  });
});
