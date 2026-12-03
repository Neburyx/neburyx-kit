import { describe, expect, it } from 'vitest';
import { INTERNAL_ERROR, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, PARSE_ERROR, errorResponse, parseMessage } from './protocol.ts';

describe('a received line', () => {
  it.each([
    ['text that is not JSON', 'not json', PARSE_ERROR, null],
    ['a batch', '[{"jsonrpc":"2.0","id":1,"method":"ping"}]', INVALID_REQUEST, null],
    ['a number', '5', INVALID_REQUEST, null],
    ['an object with no version', '{"id":1,"method":"ping"}', INVALID_REQUEST, 1],
    ['an object with another version', '{"jsonrpc":"1.0","id":"a","method":"ping"}', INVALID_REQUEST, 'a'],
    ['an object whose method is not a string', '{"jsonrpc":"2.0","id":1,"method":4}', INVALID_REQUEST, 1],
    ['an object with no method', '{"jsonrpc":"2.0","id":1}', INVALID_REQUEST, 1],
    ['a null id', '{"jsonrpc":"2.0","id":null,"method":"ping"}', INVALID_REQUEST, null],
    ['a fractional id', '{"jsonrpc":"2.0","id":1.5,"method":"ping"}', INVALID_REQUEST, null],
    ['an object id', '{"jsonrpc":"2.0","id":{},"method":"ping"}', INVALID_REQUEST, null],
    ['an array id', '{"jsonrpc":"2.0","id":[1],"method":"ping"}', INVALID_REQUEST, null],
  ])('is refused when it is %s', (_name, line, code, id) => {
    expect(parseMessage(line)).toEqual({ kind: 'invalid', code, id });
  });

  it('is a request when it has a string or an integer id, and a notification when it has none', () => {
    expect(parseMessage('{"jsonrpc":"2.0","id":"a-1","method":"ping"}')).toEqual({ kind: 'request', id: 'a-1', method: 'ping', params: undefined });
    expect(parseMessage('{"jsonrpc":"2.0","id":0,"method":"ping","params":{"x":1}}')).toEqual({ kind: 'request', id: 0, method: 'ping', params: { x: 1 } });
    expect(parseMessage('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toEqual({ kind: 'notification', method: 'notifications/initialized', params: undefined });
  });
});

describe('an error reply', () => {
  it.each([
    [PARSE_ERROR, 'Parse error'],
    [INVALID_REQUEST, 'Invalid request'],
    [METHOD_NOT_FOUND, 'Method not found'],
    [INVALID_PARAMS, 'Invalid params'],
    [INTERNAL_ERROR, 'Internal error'],
  ] as const)('holds the code %i and its fixed message', (code, message) => {
    expect(JSON.parse(errorResponse(7, code))).toEqual({ jsonrpc: '2.0', id: 7, error: { code, message } });
  });
});
