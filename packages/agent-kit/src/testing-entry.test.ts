import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as testing from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const FORBIDDEN = /from\s+['"](?:node:(?:fs|fs\/promises|net|http|https|http2|tls|dgram|dns|child_process|worker_threads|cluster|process|os)|(?:fs|net|http|https|child_process)|vitest|@langchain\/(?:anthropic|openai))['"]/;
const folder = fileURLToPath(new URL('./testing/', import.meta.url));

describe('the testing entry', () => {
  it('exports the allowlist helper, the known removed tools, the stub-model helpers, the no-egress turn with its reset and flush, the pure functions of the version record, the tool contract harness, the in-memory reader, the contract cases and behaviour suites of the expand and find_paths tools, the `get_elements`, `find_cycles`, `screen_list` and `search_entities` contract cases and the `flow_summary` contract cases and behaviour suite', () => {
    expect(Object.keys(testing).sort()).toEqual(['AIMessage', 'EXPAND_CONTRACT_CASES', 'GUARDED_PACKAGES', 'KNOWN_REMOVED_FRAMEWORK_TOOLS', 'PATH_CONTRACT_CASES', 'SCREEN_LIST_CASES', 'awaitAllCallbacks', 'createMemoryReader', 'expandBehaviourFailures', 'fakeModel', 'findCyclesContractCases', 'flowSummaryBehaviourFailures', 'flowSummaryContractCases', 'getElementsContractCases', 'lockVersions', 'pathBehaviourFailures', 'pathContractCasesFor', 'pinProblems', 'rankAndGroupContractCases', 'recordMismatches', 'recordProblems', 'resetTracingGuardForTest', 'runNoTracingEgressTurn', 'searchEntitiesContractCases', 'sharedIdentifiersContractCases', 'toolContractFailures', 'toolListFailures', 'updateRecord']);
  });

  it('is shipped code: no file under src/testing imports a network, file or process module or a test runner', () => {
    const offenders = readdirSync(folder)
      .filter((name) => name.endsWith('.ts'))
      .filter((name) => FORBIDDEN.test(readFileSync(`${folder}${name}`, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('begins with the import of the guard\'s load module, so a host that imports it first has the variables cleared before the framework loads', () => {
    expect(readFileSync(`${folder}index.ts`, 'utf8').split('\n')[0]).toBe("import '../framework-guard-load.ts';");
  });

  it('finds a planted import of a file module and of the test runner', () => {
    expect(FORBIDDEN.test("import { readFileSync } from 'node:fs';")).toBe(true);
    expect(FORBIDDEN.test("import { it } from 'vitest';")).toBe(true);
    expect(FORBIDDEN.test("import { z } from 'zod';")).toBe(false);
  });
});
