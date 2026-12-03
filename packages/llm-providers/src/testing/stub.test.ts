import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { completion, json, refusedUrl, startLocalStub, startPlainStub, type LocalStub } from './stub.ts';

let stub: LocalStub;
beforeAll(async () => {
  stub = await startLocalStub();
});
afterAll(() => stub.close());

describe('the loopback stub', () => {
  it('listens on the loopback host only, records each request and answers with the scripted reply', async () => {
    expect(stub.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    stub.reply = json(200, completion());
    const response = await fetch(`${stub.baseUrl}/v1/chat/completions`, { method: 'POST', headers: { 'x-sample': 'one' }, body: '{"a":1}' });
    expect(response.status).toBe(200);
    expect(stub.bodies.at(-1)).toBe('{"a":1}');
    expect(stub.headers.at(-1)?.['x-sample']).toBe('one');
    expect(stub.urls.at(-1)).toBe('/v1/chat/completions');
  });

  it('closes by destroying open sockets, so a call that never replies does not hold it open', async () => {
    const hanging = await startLocalStub();
    hanging.reply = () => undefined;
    const pending = fetch(hanging.baseUrl).catch(() => 'cut');
    await new Promise((resolve) => setTimeout(resolve, 30));
    await hanging.close();
    expect(await pending).toBe('cut');
  });

  it('gives a second server and a port that refuses connections', async () => {
    const other = await startPlainStub(json(200, { other: true }));
    expect(other.port).not.toBe(stub.port);
    expect(await (await fetch(other.baseUrl)).json()).toEqual({ other: true });
    await other.close();
    await expect(fetch(await refusedUrl())).rejects.toThrow();
  });
});
