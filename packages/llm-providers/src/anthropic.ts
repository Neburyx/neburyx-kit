import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import { promptRecordOf, type FailureCode, type ModelAnswer, type ModelRequest, type PromptRecord, type TextModel } from '@neburyx-kit/llm-runtime';
import { readCredential, type CredentialSource } from './credential.ts';
import { EXPIRED, startDeadline } from './deadline.ts';
import { parseServiceUrl, serviceBase } from './errors.ts';
import { UNKNOWN_USAGE, errorTypeOf, isRecord, reportFailure, usageFromCounts, type ProviderFailure } from './reply.ts';
import { fetchWithoutRedirect, isRedirectRefusal } from './transport.ts';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AnthropicLimits {
  /** One deadline over the whole call, retries included. */
  readonly timeoutMs: number;
  /** How many times a failed try is repeated. The client library's own default never applies. */
  readonly maxRetries: number;
  readonly maxTokens: number;
  readonly effort: Effort;
}

export interface AnthropicModelOptions {
  readonly model: string;
  /** The destination of the calls. Every call goes to its origin, under the path prefix the URL holds, and to no other origin; a redirect is not followed. */
  readonly baseUrl: string;
  /** The resolved credential, read at each call. */
  readonly credential: CredentialSource;
  readonly limits: AnthropicLimits;
  /** With `enabled`, the fixed instructions are the one cached system block, with the lifetime `ttl`. */
  readonly cache: { readonly enabled: boolean; readonly ttl: '5m' | '1h' };
  /** Called once for each failed call, after the last retry. Whatever it does or throws, the answer is unchanged. */
  readonly onFailure?: (failure: ProviderFailure) => void;
}

const SETTING = 'the Anthropic service URL';
const noop = (): void => undefined;
const SILENT_LOGGER = { error: noop, warn: noop, info: noop, debug: noop };

function textBlocksOf(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return (content as readonly unknown[]).flatMap((block) => (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string' ? [block['text']] : [])).join('');
}

/** Maps the body of a reply to an answer; whatever it does not recognize is a bad reply, never text. */
function answerOf(body: unknown, prompt: PromptRecord, model: string): ModelAnswer {
  if (!isRecord(body)) return { status: 'failed', code: 'bad-reply', usage: UNKNOWN_USAGE, prompt };
  const counts = isRecord(body['usage']) ? body['usage'] : {};
  const usage = usageFromCounts({ input: counts['input_tokens'], output: counts['output_tokens'], cacheRead: counts['cache_read_input_tokens'], cacheWrite: counts['cache_creation_input_tokens'] });
  const held = textBlocksOf(body['content']);
  const received = held === '' ? {} : { received: held };
  const bad: ModelAnswer = { status: 'failed', code: 'bad-reply', usage, prompt, ...received };
  const stop = body['stop_reason'];
  // A refusal is a refusal whatever the content holds: its text is never an answer, and it is handed on only for the record of the call.
  if (stop === 'refusal') return { status: 'refused', usage, prompt, ...received };
  const content = body['content'];
  if (!Array.isArray(content)) return bad;
  if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') return { status: 'failed', code: 'truncated', usage, prompt, ...received };
  if (stop !== 'end_turn' && stop !== 'stop_sequence') return bad;
  const texts: string[] = [];
  for (const block of content as readonly unknown[]) {
    if (!isRecord(block) || typeof block['type'] !== 'string') return bad;
    if (block['type'] === 'text') {
      if (typeof block['text'] !== 'string') return bad;
      texts.push(block['text']);
    } else if (block['type'] !== 'thinking' && block['type'] !== 'redacted_thinking') {
      return bad;
    }
  }
  const text = texts.join('');
  if (texts.length === 0 || text === '') return bad;
  return { status: 'ok', text, usage, model: typeof body['model'] === 'string' && body['model'] !== '' ? body['model'] : model, prompt };
}

function codeOf(error: unknown): FailureCode {
  // A reply the client library could not read as JSON.
  if (error instanceof SyntaxError) return 'bad-reply';
  if (error instanceof APIConnectionTimeoutError || error instanceof APIUserAbortError) return 'timeout';
  if (error instanceof APIConnectionError) return 'unreachable';
  if (error instanceof APIError) {
    if (error.status !== undefined && error.status >= 200 && error.status < 300) return 'bad-reply';
    if (error.status === 401 || error.status === 403) return 'rejected';
    if (error.status === 429) return 'rate-limited';
  }
  return 'provider-error';
}

/** The one place that decides what is cached: only the instructions, as the caller wrote them, as the one system block with the one breakpoint, and never the values (the question). The prefix is cached only above the model's minimum cacheable length; a shorter one is simply sent uncached. With caching off, or with no fixed part, the whole prompt is the user message. */
function promptParts(request: ModelRequest, cache: AnthropicModelOptions['cache']): Pick<Anthropic.Messages.MessageCreateParamsNonStreaming, 'system' | 'messages'> {
  if (!cache.enabled || request.instructions === undefined) return { messages: [{ role: 'user', content: request.instructions === undefined ? request.values : `${request.instructions}\n\n${request.values}` }] };
  const breakpoint = cache.ttl === '1h' ? { type: 'ephemeral' as const, ttl: '1h' as const } : { type: 'ephemeral' as const };
  return { system: [{ type: 'text', text: request.instructions, cache_control: breakpoint }], messages: [{ role: 'user', content: request.values }] };
}

function failureOf(error: unknown, code: FailureCode): ProviderFailure {
  if (isRedirectRefusal(error)) return { code, reason: 'redirect-refused' };
  if (!(error instanceof APIError) || error.status === undefined) return { code };
  if (error.status >= 200 && error.status < 300) return { code, status: error.status };
  return { code, status: error.status, errorType: errorTypeOf(error.error) };
}

/**
 * The text model for the Messages API: one user message and, with caching on, the fixed instructions as the one cached system block; no tools, no sampling parameters, no prefill, no thinking, the effort always named.
 * The credential is read at each call and handed to a client built for that call, which reads no setting from the environment; a failed call is reported to `onFailure` and nothing else is logged.
 * Throws `ProviderSettingError` when the URL is not a URL or holds user information.
 */
export function createAnthropicModel(options: AnthropicModelOptions): TextModel {
  const baseUrl = serviceBase(parseServiceUrl(options.baseUrl, SETTING));
  const { timeoutMs, maxRetries, maxTokens, effort } = options.limits;
  return {
    async complete(request: ModelRequest, signal: AbortSignal): Promise<ModelAnswer> {
      const noted: { failure?: ProviderFailure } = {};
      const answer = await attempt(request, signal, (given) => {
        noted.failure = given;
      });
      if (answer.status === 'failed') reportFailure(options.onFailure, noted.failure ?? { code: answer.code });
      return answer;
    },
  };

  async function attempt(request: ModelRequest, signal: AbortSignal, note: (failure: ProviderFailure) => void): Promise<ModelAnswer> {
    const record = promptRecordOf(request);
    const failed = (code: FailureCode): ModelAnswer => ({ status: 'failed', code, usage: UNKNOWN_USAGE, prompt: record });
    // One deadline over the whole call, the read of the credential included: the client's own timeout is per attempt and ends when the headers arrive.
    const deadline = startDeadline(timeoutMs, signal);
    try {
      const key = await Promise.race([readCredential(options.credential), deadline.expired]);
      if (key === EXPIRED) return failed('timeout');
      if (key === undefined) return failed('rejected');
      const client = new Anthropic({
        apiKey: key,
        authToken: null,
        webhookKey: null,
        baseURL: baseUrl,
        fetch: fetchWithoutRedirect,
        logLevel: 'off',
        logger: SILENT_LOGGER,
        openTelemetry: false,
        timeout: timeoutMs,
        maxRetries,
      });
      const sent = client.messages
        .create({ model: options.model, max_tokens: maxTokens, output_config: { effort }, ...promptParts(request, options.cache) }, { signal: deadline.signal })
        .then((body): ModelAnswer => answerOf(body, record, options.model));
      // The race keeps a late rejection from the abandoned call from surfacing.
      sent.catch(noop);
      const first = await Promise.race([sent, deadline.expired]);
      if (first !== EXPIRED && first.status === 'failed') note({ code: first.code, status: 200 });
      return first === EXPIRED ? failed('timeout') : first;
    } catch (error) {
      if (deadline.signal.aborted) return failed('timeout');
      const code = codeOf(error);
      note(failureOf(error, code));
      return failed(code);
    } finally {
      deadline.stop();
    }
  }
}
