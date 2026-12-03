import type { AgentControl, ToolSet } from '@neburyx-kit/agent-kit';
import { parseToolResult, type ToolDescriptor } from '@neburyx-kit/contracts';
import { INTERNAL_ERROR, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, errorResponse, isRecord, parseMessage, resultResponse, type ErrorCode, type RequestId } from './protocol.ts';

/** The protocol versions the server speaks, newest first. Both define `structuredContent` and neither has batching. */
export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18'] as const;

export interface McpServerOptions {
  readonly toolSet: ToolSet;
  /** The parsed descriptor of each tool the set holds; only the names the set offers are listed. */
  readonly descriptors: readonly ToolDescriptor[];
  readonly name?: string;
  readonly version?: string;
}

class Refusal extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super('refused');
    this.code = code;
  }
}

const freshControl = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

/**
 * An MCP server over a tool set, as a function: it takes one received line and resolves with the line to send, or `undefined` for a notification. It does no I/O and never writes standard error.
 * Lines are handled one at a time, in the order they were given.
 */
export function createMcpServer(options: McpServerOptions) {
  const byName = new Map(options.descriptors.map((descriptor) => [descriptor.name, descriptor]));
  let initialized = false;
  let calls = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const list = () =>
    options.toolSet.offers().map((offer) => {
      const descriptor = byName.get(offer.name);
      if (descriptor === undefined) throw new Error(`No descriptor was given for the tool ${offer.name}`);
      return { name: offer.name, description: offer.description, inputSchema: descriptor.inputSchema, _meta: { version: descriptor.version } };
    });
  const listed = list();

  const call = async (params: unknown) => {
    if (!isRecord(params) || typeof params['name'] !== 'string') throw new Refusal(INVALID_PARAMS);
    const args = params['arguments'] === undefined ? {} : params['arguments'];
    if (!isRecord(args)) throw new Refusal(INVALID_PARAMS);
    const name = params['name'];
    if (!options.toolSet.offers().some((offer) => offer.name === name)) throw new Refusal(INVALID_PARAMS);
    calls += 1;
    const text = await options.toolSet.dispatch({ callId: `mcp-${calls}`, name, args }, freshControl());
    const parsed = parseToolResult(JSON.parse(text));
    if (!parsed.ok) throw new Error('The tool returned a result that is not a tool result');
    const status = parsed.value.status;
    return { content: [{ type: 'text', text }], structuredContent: parsed.value, isError: status === 'failed' || status === 'refused' };
  };

  const initialize = (params: unknown) => {
    if (!isRecord(params) || typeof params['protocolVersion'] !== 'string') throw new Refusal(INVALID_PARAMS);
    const asked = params['protocolVersion'];
    const version = SUPPORTED_VERSIONS.find((supported) => supported === asked) ?? SUPPORTED_VERSIONS[0];
    initialized = true;
    return { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: { name: options.name ?? 'example-mcp-server', version: options.version ?? '0.0.0' } };
  };

  const answer = async (id: RequestId, method: string, params: unknown): Promise<string> => {
    try {
      if (method === 'ping') return resultResponse(id, {});
      if (method === 'initialize') {
        if (initialized) throw new Refusal(INVALID_REQUEST);
        return resultResponse(id, initialize(params));
      }
      if (!initialized) throw new Refusal(INVALID_REQUEST);
      if (method === 'tools/list') {
        if (params !== undefined && !isRecord(params)) throw new Refusal(INVALID_PARAMS);
        if (isRecord(params) && 'cursor' in params) throw new Refusal(INVALID_PARAMS);
        return resultResponse(id, { tools: listed });
      }
      if (method === 'tools/call') return resultResponse(id, await call(params));
      throw new Refusal(METHOD_NOT_FOUND);
    } catch (error) {
      return errorResponse(id, error instanceof Refusal ? error.code : INTERNAL_ERROR);
    }
  };

  const handleNow = async (line: string): Promise<string | undefined> => {
    const message = parseMessage(line);
    if (message.kind === 'invalid') return errorResponse(message.id, message.code);
    if (message.kind === 'notification') return undefined;
    return answer(message.id, message.method, message.params);
  };

  /** Handles one line after every earlier line has been handled. */
  const handle = (line: string): Promise<string | undefined> => {
    const next = queue.then(() => handleNow(line));
    queue = next.catch(() => undefined);
    return next;
  };

  /** The reply to a line the framing refused for its length. */
  const tooLong = (): string => errorResponse(null, INVALID_REQUEST);

  return { handle, tooLong };
}
