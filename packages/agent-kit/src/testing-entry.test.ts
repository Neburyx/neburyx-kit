import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as testing from './testing/index.ts';

const FORBIDDEN = /from\s+['"](?:node:(?:fs|fs\/promises|net|http|https|http2|tls|dgram|dns|child_process|worker_threads|cluster|process|os)|(?:fs|net|http|https|child_process)|vitest|@langchain\/(?:anthropic|openai))['"]/;
const folder = fileURLToPath(new URL('./testing/', import.meta.url));

describe('the testing entry', () => {
  it('exports the allowlist helper, the known removed tools, the stub-model helpers and the pure functions of the version record', () => {
    expect(Object.keys(testing).sort()).toEqual(['AIMessage', 'GUARDED_PACKAGES', 'KNOWN_REMOVED_FRAMEWORK_TOOLS', 'fakeModel', 'lockVersions', 'pinProblems', 'recordMismatches', 'recordProblems', 'toolListFailures', 'updateRecord']);
  });

  it('is shipped code: no file under src/testing imports a network, file or process module or a test runner', () => {
    const offenders = readdirSync(folder)
      .filter((name) => name.endsWith('.ts'))
      .filter((name) => FORBIDDEN.test(readFileSync(`${folder}${name}`, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('finds a planted import of a file module and of the test runner', () => {
    expect(FORBIDDEN.test("import { readFileSync } from 'node:fs';")).toBe(true);
    expect(FORBIDDEN.test("import { it } from 'vitest';")).toBe(true);
    expect(FORBIDDEN.test("import { z } from 'zod';")).toBe(false);
  });
});
