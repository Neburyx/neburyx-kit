import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const fixtureFolder = fileURLToPath(new URL('./fixtures/lint/', import.meta.url));

async function messagesFor(file: string): Promise<string[]> {
  const eslint = new ESLint({ overrideConfigFile: fileURLToPath(new URL('../eslint.config.js', import.meta.url)), ignore: false });
  const [result] = await eslint.lintFiles([`${fixtureFolder}${file}`]);
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

describe('the lint configuration', () => {
  it('refuses an explicit any', async () => {
    expect(await messagesFor('explicit-any.ts')).toContain('@typescript-eslint/no-explicit-any');
  });

  it('refuses a non-null assertion', async () => {
    expect(await messagesFor('non-null-assertion.ts')).toContain('@typescript-eslint/no-non-null-assertion');
  });

  it('refuses a ts-ignore comment', async () => {
    expect(await messagesFor('ts-ignore.ts')).toContain('@typescript-eslint/ban-ts-comment');
  });

  it('accepts clean code', async () => {
    expect(await messagesFor('clean.ts')).toEqual([]);
  });
});
