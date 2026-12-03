/** A helper for the tests only: what a test client of the example does: sends one message to the server function and reads the reply. */
import type { Host } from './host.ts';

export type Reply = { readonly jsonrpc: string; readonly id: unknown; readonly result?: Record<string, unknown>; readonly error?: { readonly code: number; readonly message: string } };

export async function send(host: Host, message: unknown): Promise<Reply | undefined> {
  const text = await host.server.handle(typeof message === 'string' ? message : JSON.stringify(message));
  return text === undefined ? undefined : (JSON.parse(text) as Reply); // the server writes only JSON-RPC replies
}

export const initialize = async (host: Host, protocolVersion = '2025-06-18') => send(host, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '0' } } });

export const request = (id: unknown, method: string, params?: unknown) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
