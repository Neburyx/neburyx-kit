import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FORBIDDEN = /from\s+['"](?:node:[a-z/_]+|(?:fs|net|http|https|child_process)|vitest|@langchain\/[a-z-]+(?:\/[a-z/-]+)?|langchain|deepagents|@neburyx-kit\/llm-(?:runtime|providers))['"]/u;
const FILES = ['screen-list.ts', 'testing/screen-list-cases.ts'];
const read = (name: string): string => readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8');

describe('the screening tool files', () => {
  it.each(FILES)('%s opens no connection, reads no file, imports no framework and no model package', (name) => {
    expect(read(name)).not.toMatch(FORBIDDEN);
    expect(read(name)).not.toMatch(/\b(?:fetch|process\.env|readFileSync|XMLHttpRequest)\b/u);
  });

  it('finds a planted file module, framework and model import', () => {
    expect(FORBIDDEN.test("import { readFileSync } from 'node:fs';")).toBe(true);
    expect(FORBIDDEN.test("import { x } from '@langchain/core/messages';")).toBe(true);
    expect(FORBIDDEN.test("import { x } from '@neburyx-kit/llm-runtime';")).toBe(true);
    expect(FORBIDDEN.test("import { z } from 'zod';")).toBe(false);
  });
});
