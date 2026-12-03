import './framework-guard-load.ts';
import { registerHarnessProfile } from 'deepagents';
import { AUDITED_MODEL_NAME } from '@neburyx-kit/llm-runtime';

/** The names deepagents adds on its own: the file tools, the shell, the sub-agent tool, the async-task tools and the planning tool. None is ever offered or run. */
export const DEFAULT_TOOL_NAMES = ['ls', 'read_file', 'write_file', 'edit_file', 'delete', 'glob', 'grep', 'execute', 'task', 'write_todos', 'start_async_task', 'check_async_task', 'update_async_task', 'cancel_async_task', 'list_async_tasks'] as const;

/** The profile key of the audited chat model: the part of its `model_name` before the colon, so the pair cannot drift apart. */
export const AUDITED_PROFILE_KEY: string = AUDITED_MODEL_NAME.split(':')[0] ?? AUDITED_MODEL_NAME;

/** The profile keys of the audited chat model and of a bare model of each provider. */
export const PROFILE_KEYS: readonly string[] = [AUDITED_PROFILE_KEY, 'openai', 'anthropic'];

let profilesRegistered = false;

/**
 * Registers the profile that has deepagents' exclusion middleware remove its own tools from every request. It applies to the audited model through its `model_name`, and to a bare model of a provider; a model that names
 * neither gets no profile and the loop's own filter alone keeps deepagents' tools from it.
 */
export function registerProfiles(): void {
  if (profilesRegistered) return;
  profilesRegistered = true;
  for (const key of PROFILE_KEYS) registerHarnessProfile(key, { excludedTools: [...DEFAULT_TOOL_NAMES], generalPurposeSubagent: { enabled: false } });
}
