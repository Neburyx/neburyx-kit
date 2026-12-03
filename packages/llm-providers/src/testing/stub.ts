import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';

export type StubReply = (response: ServerResponse, request: IncomingMessage) => void;

export const json =
  (status: number, body: unknown): StubReply =>
  (response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };

/** A reply in the chat-completions form. */
export const completion = (extra: Record<string, unknown> = {}, message: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  model: 'local-model',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'A synthetic answer.', ...message } }],
  usage: { prompt_tokens: 12, completion_tokens: 34 },
  ...extra,
});

/** A reply in the Messages form. */
export const message = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'model-a',
  content: [{ type: 'text', text: 'A synthetic answer.' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 34 },
  ...extra,
});

export interface StubServer {
  readonly baseUrl: string;
  readonly port: number;
  close: () => Promise<void>;
}

export interface LocalStub extends StubServer {
  readonly bodies: string[];
  readonly headers: Record<string, string | string[] | undefined>[];
  readonly urls: string[];
  reply: StubReply;
}

const LOOPBACK = '127.0.0.1';

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<StubServer> {
  const sockets = new Set<Socket>();
  const server: Server = createServer(handler);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const bound = server.address();
  const port = typeof bound === 'object' && bound !== null ? bound.port : 0;
  return {
    baseUrl: `http://${LOOPBACK}:${port}`,
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** A server on the loopback host that records each request and answers with `reply`, which a test sets. */
export async function startLocalStub(): Promise<LocalStub> {
  const stub: { bodies: string[]; headers: LocalStub['headers']; urls: string[]; reply: StubReply } = { bodies: [], headers: [], urls: [], reply: json(200, completion()) };
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      stub.bodies.push(Buffer.concat(chunks).toString('utf8'));
      stub.headers.push(request.headers);
      stub.urls.push(request.url ?? '');
      stub.reply(response, request);
    });
  });
  return Object.assign(stub, server);
}

/** A second server on the loopback host, for a test that needs another destination. */
export function startPlainStub(reply: StubReply): Promise<StubServer> {
  return listen((request, response) => {
    request.resume();
    request.on('end', () => reply(response, request));
  });
}

/** The URL of a loopback port that refuses connections. */
export async function refusedUrl(): Promise<string> {
  const server = await listen(() => undefined);
  await server.close();
  return server.baseUrl;
}
