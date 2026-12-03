import { describe, expect, it } from 'vitest';
import { initialize, request, send } from './client.ts';
import { createHost } from './host.ts';
import { SUPPORTED_VERSIONS } from './server.ts';

describe('the lifecycle', () => {
  it('refuses every request but initialize and ping before initialize, and answers ping with an empty result', async () => {
    const host = createHost();
    expect((await send(host, request(1, 'tools/list')))?.error).toEqual({ code: -32600, message: 'Invalid request' });
    expect((await send(host, request(2, 'tools/call', { name: 'search_entities' })))?.error?.code).toBe(-32600);
    expect(await send(host, request(3, 'ping'))).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
  });

  it('answers initialize with the version asked when it is supported, else the newest, and with the tools capability', async () => {
    const asked = await initialize(createHost(), '2025-06-18');
    expect(asked?.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: expect.any(String), version: expect.any(String) } });
    expect((await initialize(createHost(), '1999-01-01'))?.result?.['protocolVersion']).toBe(SUPPORTED_VERSIONS[0]);
    expect(SUPPORTED_VERSIONS).toEqual(['2025-11-25', '2025-06-18']);
  });

  it.each([
    ['no params', undefined],
    ['params that are not an object', 5],
    ['no protocol version', {}],
    ['a protocol version that is not a string', { protocolVersion: 3 }],
  ])('refuses initialize with %s as invalid params and stays uninitialized', async (_name, params) => {
    const host = createHost();
    expect((await send(host, request(1, 'initialize', params)))?.error).toEqual({ code: -32602, message: 'Invalid params' });
    expect((await send(host, request(2, 'tools/list')))?.error?.code).toBe(-32600);
  });

  it('refuses a second initialize, and serves requests after the initialize reply and before the initialized notification', async () => {
    const host = createHost();
    await initialize(host);
    expect((await initialize(host))?.error).toEqual({ code: -32600, message: 'Invalid request' });
    expect((await send(host, request(5, 'tools/list')))?.result).toBeDefined();
  });

  it('gives no reply to the initialized notification or to any other notification, and refuses an unknown method with an id', async () => {
    const host = createHost();
    await initialize(host);
    expect(await send(host, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(await send(host, { jsonrpc: '2.0', method: 'notifications/anything', params: { a: 1 } })).toBeUndefined();
    expect((await send(host, request(9, 'resources/list')))?.error).toEqual({ code: -32601, message: 'Method not found' });
  });

  it('echoes a string or an integer id and refuses a bad id, then stays usable', async () => {
    const host = createHost();
    expect((await send(host, request('abc', 'ping')))?.id).toBe('abc');
    expect((await send(host, request(null, 'ping')))).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await send(host, 'not json'))).toMatchObject({ id: null, error: { code: -32700, message: 'Parse error' } });
    expect((await send(host, request(4, 'ping')))?.result).toEqual({});
  });

  it('accepts params._meta on every method', async () => {
    const host = createHost();
    expect((await send(host, request(1, 'initialize', { protocolVersion: '2025-06-18', _meta: { progressToken: 1 } })))?.result).toBeDefined();
    expect((await send(host, request(2, 'tools/list', { _meta: { progressToken: 2 } })))?.result).toBeDefined();
    expect((await send(host, request(3, 'ping', { _meta: {} })))?.result).toEqual({});
  });

  it('handles lines one at a time: a ping sent while a slow read is waiting is answered only after that read is', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reader = {
      read: async () => {
        await gate;
        return { status: 'refused' as const, code: 'held' };
      },
    };
    const host = createHost({ reader });
    await initialize(host);
    const order: string[] = [];
    const slow = host.server.handle(JSON.stringify(request(1, 'tools/call', { name: 'search_entities', arguments: { property: 'alpha', value: 'red' } }))).then(() => order.push('read'));
    const quick = host.server.handle(JSON.stringify(request(2, 'ping'))).then(() => order.push('ping'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual([]);
    release();
    await Promise.all([slow, quick]);
    expect(order).toEqual(['read', 'ping']);
  });
});

describe('the tool list', () => {
  it('lists each offered tool with its description, the descriptor input schema unchanged, its version and no output schema', async () => {
    const host = createHost();
    await initialize(host);
    const result = (await send(host, request(1, 'tools/list')))?.result;
    const tools = result?.['tools'] as { name: string; description: string; inputSchema: unknown; _meta: { version: string }; outputSchema?: unknown }[]; // the shape of what the server wrote, checked by the assertions that follow
    const offers = host.toolSet.offers();
    expect(tools.map((tool) => tool.name)).toEqual(offers.map((offer) => offer.name));
    for (const tool of tools) {
      const descriptor = host.descriptors.find((entry) => entry.name === tool.name);
      expect(tool.inputSchema).toEqual(descriptor?.inputSchema);
      expect(tool._meta).toEqual({ version: descriptor?.version });
      expect(tool.description).toBe(offers.find((offer) => offer.name === tool.name)?.description);
      expect('outputSchema' in tool).toBe(false);
    }
  });

  it('refuses a cursor, because the list is not paged', async () => {
    const host = createHost();
    await initialize(host);
    expect((await send(host, request(1, 'tools/list', { cursor: 'next' })))?.error).toEqual({ code: -32602, message: 'Invalid params' });
  });
});
