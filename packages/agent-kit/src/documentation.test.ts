import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as api from './index.ts';
import * as testing from './testing/index.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const here = dirname(fileURLToPath(import.meta.url));
const packageFolder = join(here, '..');
const repositoryRoot = join(packageFolder, '..', '..');
const PRIVATE_ID = /\b(EP|FE|DC|DD|DR|DA|OD|B)-?\d/;
const read = (path: string): string => readFileSync(path, 'utf8');

function typeExports(indexPath: string): string[] {
  return [...read(indexPath).matchAll(/export type \{([^}]*)\}/g)].flatMap((match) => (match[1] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== ''));
}

function listedNames(markdown: string, heading: string): string[] {
  const section = (markdown.split(heading)[1] ?? '').split('\n## ')[0] ?? '';
  return [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1] ?? '');
}

describe('the package README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const cases = [
    { heading: '## API reference', exported: [...Object.keys(api), ...typeExports(join(here, 'index.ts'))].sort() },
    { heading: '## Testing entry reference', exported: [...Object.keys(testing), ...typeExports(join(here, 'testing', 'index.ts'))].sort() },
  ];

  it.each(cases)('lists every value and type export under $heading, once', ({ heading, exported }) => {
    const listed = listedNames(readme, heading);
    expect(exported.filter((name) => !listed.includes(name))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it.each(cases)('names no export that does not exist under $heading', ({ heading, exported }) => {
    expect(listedNames(readme, heading).filter((name) => !exported.includes(name))).toEqual([]);
  });

  it('keeps the test helpers out of the main entry', () => {
    for (const name of Object.keys(testing)) expect(Object.keys(api)).not.toContain(name);
  });

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });

  it('finds an export with no entry and an entry with no export', () => {
    const planted = '## API reference\n\n| Export | What |\n|---|---|\n| `runAgent` | x |\n| `notThere` | y |\n';
    expect(listedNames(planted, '## API reference')).toEqual(['runAgent', 'notThere']);
    expect(Object.keys(api).filter((name) => !listedNames(planted, '## API reference').includes(name)).length).toBeGreaterThan(0);
  });
});

describe('the rank_and_group documentation', () => {
  const readme = read(join(packageFolder, 'README.md'));

  it('has a section that states the host options, the arguments, the output and its counts, the citations and the four results', () => {
    const section = (readme.split('\n## The rank_and_group tool')[1] ?? '').split('\n## ')[0] ?? '';
    for (const word of ['createRankAndGroupTool', 'runner', 'projection', 'signal', 'CENTRALITY_ALGORITHMS', 'louvainCommunities', 'measure', 'top', 'seed', 'resolution', 'ranking', 'groups', 'rankingDone', 'groupsDone', 'rankedCount', 'groupCount', 'unknown', 'RANK_AND_GROUP_COVERAGE_KEY', '`ok`', '`partial`', '`refused`', '`failed`', 'rankAndGroupContractCases', 'addStarter']) {
      expect(section, word).toContain(word);
    }
  });

  it('has a changelog entry', () => {
    expect(read(join(packageFolder, 'CHANGELOG.md'))).toContain('`rank_and_group`');
  });
});

describe('the package metadata and the repository documents', () => {
  const metadata: Record<string, unknown> = JSON.parse(read(join(packageFolder, 'package.json')));

  it('is Apache-2.0, a module, exports its two entry points only and carries the exact dependency list', () => {
    expect(metadata['license']).toBe('Apache-2.0');
    expect(metadata['type']).toBe('module');
    expect(metadata['exports']).toEqual({ '.': './src/index.ts', './testing': './src/testing/index.ts' });
    expect(Object.keys(metadata['dependencies'] as object).sort()).toEqual(['@langchain/core', '@neburyx-kit/contracts', '@neburyx-kit/graph-analysis', '@neburyx-kit/llm-runtime', '@neburyx-kit/screening', 'deepagents', 'langchain', 'zod']);
  });

  it('pins the framework core at the version the model runtime pins, so the tree resolves one', () => {
    const runtime: { dependencies: Record<string, string> } = JSON.parse(read(join(packageFolder, '..', 'llm-runtime', 'package.json')));
    expect((metadata['dependencies'] as Record<string, string>)['@langchain/core']).toBe(runtime.dependencies['@langchain/core']);
  });

  it('is named in the repository README and CLAUDE.md', () => {
    expect(read(join(repositoryRoot, 'README.md'))).toContain('packages/agent-kit');
    expect(read(join(repositoryRoot, 'CLAUDE.md'))).toContain('packages/agent-kit');
  });
});

describe('the flow_summary section of the README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const section = (readme.split('## The flow_summary tool')[1] ?? '').split('\n## ')[0] ?? '';

  it('states the input, the output, what the host supplies and what the two signals rest on', () => {
    for (const phrase of ['windowStart', 'windowEnd', 'minLinks', 'maxDelaySeconds', 'minAmount', 'linkRole', 'fanIn', 'fanOut', 'rapidMovement', 'skipped', 'FLOW_SUMMARY_COVERAGE_KEY', 'unknown-algorithm', 'filters its own unit only', 'carry an amount', 'value-carrying links']) {
      expect(section).toContain(phrase);
    }
  });

  it('names the same input fields as the descriptor', () => {
    const fields = Object.keys(api.flowSummaryDescriptor.inputSchema.properties);
    for (const field of fields) expect(section).toContain(`\`${field}\``);
  });

  it('states the completion rules: ok, partial, refused and failed, the omitted codes and the shared deadline', () => {
    for (const phrase of ['`ok` when both runs finished', '`partial`', 'fan-<code>', 'rapid-movement-<code>', 'rapid-movement-deadline', '`refused`', '`cancelled`', '`failed`', 'The deadline is the tool\'s', 'whole number of milliseconds']) {
      expect(section).toContain(phrase);
    }
  });

  it('names the behaviour suite and its fixture in the testing reference', () => {
    const listed = listedNames(readme, '## Testing entry reference');
    for (const name of ['flowSummaryBehaviourFailures', 'FlowSummaryBehaviourFixture', 'FlowSummaryBehaviourFailure', 'FlowSummaryBehaviourCode']) expect(listed).toContain(name);
    expect(section).toContain('flowSummaryBehaviourFailures');
  });

  it('is found by its heading and holds no private ID', () => {
    expect(section.length).toBeGreaterThan(500);
    expect(section).not.toMatch(PRIVATE_ID);
  });
});
