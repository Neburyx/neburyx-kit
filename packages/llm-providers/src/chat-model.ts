import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAI } from '@langchain/openai';
import { auditChatModel, type AuditedModelHook, type ToolChatModel } from '@neburyx-kit/llm-runtime';
import { readCredential, type CredentialSource } from './credential.ts';
import { parseServiceUrl, serviceBase } from './errors.ts';
import type { AnthropicModelOptions } from './anthropic.ts';
import { fetchWithoutRedirect } from './transport.ts';

export interface AnthropicChatModelOptions {
  readonly model: string;
  /** The destination of the calls: every call goes to its origin, under the path prefix the URL holds, and to no other origin; a redirect is not followed. */
  readonly baseUrl: string;
  /** The resolved credential, read once, when the model is built. */
  readonly credential: CredentialSource;
  readonly limits: Pick<AnthropicModelOptions['limits'], 'timeoutMs' | 'maxTokens' | 'effort'>;
  readonly cache: AnthropicModelOptions['cache'];
  readonly hook: AuditedModelHook;
}

export interface OpenAiCompatibleChatModelOptions {
  readonly model: string;
  /** The endpoint of an OpenAI-compatible server, without the `/v1` path. */
  readonly baseUrl: string;
  readonly limits: { readonly timeoutMs: number; readonly maxTokens: number };
  /** A credential, only when the endpoint wants one; read once, when the model is built. Without one the bearer value is a fixed placeholder. */
  readonly credential?: CredentialSource;
  readonly hook: AuditedModelHook;
}

const NO_KEY = 'a-local-server-needs-no-key';

/**
 * The chat model of one turn for the Messages API: the given model, credential, timeout, output-token limit and effort, and no retries. Every call it makes writes its audit event.
 * Undefined when the credential cannot be used; the reason is never kept, since it could name a path. Throws `ProviderSettingError` for a URL that is not a URL or holds user information.
 * The package changes no environment variable: a host that wants the framework's own tracing off runs the model under the guard that does it.
 */
export async function createAnthropicChatModel(options: AnthropicChatModelOptions): Promise<ToolChatModel | undefined> {
  const baseUrl = serviceBase(parseServiceUrl(options.baseUrl, 'the Anthropic service URL'));
  const key = await readCredential(options.credential);
  if (key === undefined) return undefined;
  const { timeoutMs, maxTokens, effort } = options.limits;
  const model = new ChatAnthropic({
    model: options.model,
    apiKey: key,
    maxTokens,
    maxRetries: 0,
    anthropicApiUrl: baseUrl,
    clientOptions: { timeout: timeoutMs, logLevel: 'off', openTelemetry: false, authToken: null, webhookKey: null, fetch: fetchWithoutRedirect },
    invocationKwargs: { output_config: { effort } },
  });
  return auditChatModel(model, { ...options.hook, ...(options.cache.enabled ? { cache: { ttl: options.cache.ttl } } : {}) });
}

/** The chat model for an OpenAI-compatible endpoint (a self-hosted server), with the same timeout and output-token limit as the Anthropic one and no retries. Every call it makes writes its audit event. Undefined when a credential is given and cannot be used. */
export async function createOpenAiCompatibleChatModel(options: OpenAiCompatibleChatModelOptions): Promise<ToolChatModel | undefined> {
  const baseUrl = serviceBase(parseServiceUrl(options.baseUrl, 'the OpenAI-compatible service URL'));
  const key = options.credential === undefined ? NO_KEY : await readCredential(options.credential);
  if (key === undefined) return undefined;
  const model = new ChatOpenAI({
    model: options.model,
    apiKey: key,
    maxTokens: options.limits.maxTokens,
    timeout: options.limits.timeoutMs,
    maxRetries: 0,
    configuration: { baseURL: `${baseUrl}/v1`, logLevel: 'off', organization: null, project: null, webhookSecret: null, fetch: fetchWithoutRedirect },
  });
  return auditChatModel(model, options.hook);
}
