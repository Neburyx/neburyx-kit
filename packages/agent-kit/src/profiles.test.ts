import { AUDITED_MODEL_NAME } from '@neburyx-kit/llm-runtime';
import { describe, expect, it, vi } from 'vitest';

const registered: string[] = [];
vi.mock('deepagents', async (importOriginal) => {
  const original = await importOriginal<typeof import('deepagents')>();
  return { ...original, registerHarnessProfile: (key: string) => void registered.push(key) };
});

describe('registerProfiles', () => {
  it('registers the exclusion profile once, for the key derived from the audited model name, openai and anthropic, and a second call changes nothing', async () => {
    const { AUDITED_PROFILE_KEY, registerProfiles } = await import('./profiles.ts');
    registerProfiles();
    registerProfiles();
    expect(AUDITED_PROFILE_KEY).toBe(AUDITED_MODEL_NAME.split(':')[0]);
    expect(registered).toEqual([AUDITED_PROFILE_KEY, 'openai', 'anthropic']);
  });
});
