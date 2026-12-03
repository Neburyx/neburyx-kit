export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

export type ErrorCode = typeof PARSE_ERROR | typeof INVALID_REQUEST | typeof METHOD_NOT_FOUND | typeof INVALID_PARAMS | typeof INTERNAL_ERROR;

/** One fixed message for each code: it never holds a thrown error's text, an argument or a value. */
const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  [PARSE_ERROR]: 'Parse error',
  [INVALID_REQUEST]: 'Invalid request',
  [METHOD_NOT_FOUND]: 'Method not found',
  [INVALID_PARAMS]: 'Invalid params',
  [INTERNAL_ERROR]: 'Internal error',
};

export type RequestId = string | number;

export const errorResponse = (id: RequestId | null, code: ErrorCode): string => JSON.stringify({ jsonrpc: '2.0', id, error: { code, message: MESSAGES[code] } });
export const resultResponse = (id: RequestId, result: unknown): string => JSON.stringify({ jsonrpc: '2.0', id, result });

export type Message =
  | { readonly kind: 'invalid'; readonly code: ErrorCode; readonly id: RequestId | null }
  | { readonly kind: 'request'; readonly id: RequestId; readonly method: string; readonly params: unknown }
  | { readonly kind: 'notification'; readonly method: string; readonly params: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is RequestId => typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));

/** Reads one received line as a JSON-RPC message. A batch is refused: the versions the server speaks have none. */
export function parseMessage(line: string): Message {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { kind: 'invalid', code: PARSE_ERROR, id: null };
  }
  if (!isRecord(value)) return { kind: 'invalid', code: INVALID_REQUEST, id: null };
  const hasId = 'id' in value;
  const id = value['id'];
  if (hasId && !isId(id)) return { kind: 'invalid', code: INVALID_REQUEST, id: null };
  if (value['jsonrpc'] !== '2.0' || typeof value['method'] !== 'string') return { kind: 'invalid', code: INVALID_REQUEST, id: isId(id) ? id : null };
  return isId(id) ? { kind: 'request', id, method: value['method'], params: value['params'] } : { kind: 'notification', method: value['method'], params: value['params'] };
}

export { isRecord };
