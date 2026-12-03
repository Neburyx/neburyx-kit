import { promptRecordOf, type FailureCode, type ModelAnswer, type ModelRequest, type PromptRecord, type TextModel } from '@neburyx-kit/llm-runtime';
import { startDeadline } from './deadline.ts';
import { ProviderSettingError, parseServiceUrl, serviceBase } from './errors.ts';
import { UNKNOWN_USAGE, codeOfStatus, errorTypeOf, isRecord, reportFailure, usageFromCounts, type ProviderFailure } from './reply.ts';
import { fetchWithoutRedirect, isRedirectRefusal } from './transport.ts';

export interface LocalModelOptions {
  /** The URL of the local server: `http`, a loopback host, no user information. */
  readonly baseUrl: string;
  readonly model: string;
  readonly limits: { readonly timeoutMs: number; readonly maxTokens: number };
  /** `off` asks the server's chat template not to think (`chat_template_kwargs` with `enable_thinking` false); absent, the model's own default is in effect. */
  readonly thinking?: 'off';
  /** A JSON schema by prompt id; a call for a prompt that has one asks the server to constrain its reply to it. */
  readonly schemas?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Called once for each failed call. Whatever it does or throws, the answer is unchanged. */
  readonly onFailure?: (failure: ProviderFailure) => void;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);
const COMPLETIONS_PATH = '/v1/chat/completions';
const SETTING = 'the local server URL';

function completionsUrl(baseUrl: string): string {
  const parsed = parseServiceUrl(baseUrl, SETTING);
  if (parsed.protocol !== 'http:') throw new ProviderSettingError(`${SETTING} must use http`);
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) throw new ProviderSettingError(`${SETTING} must be a loopback host (127.0.0.1, ::1 or localhost)`);
  return `${serviceBase(parsed)}${COMPLETIONS_PATH}`;
}

function answerOf(body: unknown, prompt: PromptRecord, model: string): ModelAnswer {
  if (!isRecord(body)) return { status: 'failed', code: 'bad-reply', usage: UNKNOWN_USAGE, prompt };
  const counts = isRecord(body['usage']) ? body['usage'] : {};
  const usage = usageFromCounts({ input: counts['prompt_tokens'], output: counts['completion_tokens'] });
  const choice = Array.isArray(body['choices']) ? (body['choices'] as readonly unknown[])[0] : undefined;
  const message = isRecord(choice) && isRecord(choice['message']) ? choice['message'] : undefined;
  if (!isRecord(choice) || message === undefined) return { status: 'failed', code: 'bad-reply', usage, prompt };
  const content = typeof message['content'] === 'string' ? message['content'] : '';
  const received = content === '' ? {} : { received: content };
  const refusal = message['refusal'];
  if (typeof refusal === 'string' && refusal !== '') return { status: 'refused', usage, prompt, ...received };
  const finish = choice['finish_reason'];
  if (finish === 'length') return { status: 'failed', code: 'truncated', usage, prompt, ...received };
  const bad: ModelAnswer = { status: 'failed', code: 'bad-reply', usage, prompt, ...received };
  if (finish !== 'stop') return bad;
  const calls = message['tool_calls'];
  if (Array.isArray(calls) && calls.length > 0) return bad;
  if (content === '') return bad;
  return { status: 'ok', text: content, usage, model: typeof body['model'] === 'string' && body['model'] !== '' ? body['model'] : model, prompt };
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * A text model for a local server that speaks the OpenAI chat completions form: one system message with the fixed instructions when there are any, one user message with the values, no sampling field, no tools, no stream.
 * It sends no credential, builds only for a loopback URL and follows no redirect; the reasoning a model returns apart from its answer is never read. A failed call is reported to `onFailure` and nothing else is logged.
 */
export function createLocalModel(options: LocalModelOptions): TextModel {
  const url = completionsUrl(options.baseUrl);
  const { timeoutMs, maxTokens } = options.limits;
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
    const schema = options.schemas?.[request.promptId];
    const messages = [...(request.instructions === undefined ? [] : [{ role: 'system', content: request.instructions }]), { role: 'user', content: request.values }];
    const body = JSON.stringify({
      model: options.model,
      messages,
      max_tokens: maxTokens,
      stream: false,
      ...(options.thinking === 'off' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      ...(schema === undefined ? {} : { response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } } }),
    });

    const deadline = startDeadline(timeoutMs, signal);
    try {
      const response = await fetchWithoutRedirect(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: deadline.signal });
      if (!response.ok) {
        const code = codeOfStatus(response.status);
        const error = await jsonOf(response);
        if (deadline.signal.aborted) return failed('timeout');
        note({ code, status: response.status, errorType: errorTypeOf(error) });
        return failed(code);
      }
      const parsed = await jsonOf(response);
      if (deadline.signal.aborted) return failed('timeout');
      const answer = answerOf(parsed, record, options.model);
      if (answer.status === 'failed') note({ code: answer.code, status: response.status });
      return answer;
    } catch (error) {
      if (deadline.signal.aborted) return failed('timeout');
      note(isRedirectRefusal(error) ? { code: 'unreachable', reason: 'redirect-refused' } : { code: 'unreachable' });
      return failed('unreachable');
    } finally {
      deadline.stop();
    }
  }
}
