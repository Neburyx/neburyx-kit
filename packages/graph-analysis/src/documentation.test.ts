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
const PRIVATE_ID = /\b(EP|FE|DC|DD|DR|OD|B)-?\d/;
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

  it('states the default and the ceiling of every limit as the constants hold them', () => {
    for (const name of api.LIMIT_NAMES) {
      const row = readme.split('\n').find((line) => line.startsWith(`| \`${name}\``));
      expect(row, name).toBeDefined();
      expect(row).toContain(`| ${String(api.DEFAULT_LIMITS[name])} |`);
      expect(row).toContain(`| ${String(api.LIMIT_CEILINGS[name])} |`);
    }
  });

  it('holds no private ID, label or feature name', () => {
    expect(readme).not.toMatch(PRIVATE_ID);
  });
});

describe('the centrality documentation', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const names = ['degreeCentrality', 'betweennessCentrality', 'pagerank', 'CENTRALITY_ALGORITHMS'] as const;

  it.each(names)('exports %s from the entry and lists it in the API reference', (name) => {
    expect(Object.keys(api)).toContain(name);
    expect(listedNames(readme, '## API reference')).toContain(name);
  });

  it('registers the three measures in order', () => {
    expect(api.CENTRALITY_ALGORITHMS).toEqual([api.degreeCentrality, api.betweennessCentrality, api.pagerank]);
    expect(api.CENTRALITY_ALGORITHMS.map((algorithm) => algorithm.name)).toEqual(['degree_centrality', 'betweenness_centrality', 'pagerank']);
  });

  it('has a Centrality section that names each measure, its settings, the stopping rule and the numbers to read with care', () => {
    const section = (readme.split('\n## Centrality')[1] ?? '').split('\n## ')[0] ?? '';
    for (const word of ['degree_centrality', 'betweenness_centrality', 'pagerank', 'CENTRALITY_ALGORITHMS', 'rankBy', 'normalized', 'damping', 'maxIterations', 'tolerance', 'converged: false', '12 decimal places', 'limit-steps']) {
      expect(section, word).toContain(word);
    }
  });

  it('has a changelog entry', () => {
    expect(read(join(packageFolder, 'CHANGELOG.md'))).toContain('Centrality measures');
  });
});

describe('the community documentation', () => {
  const readme = read(join(packageFolder, 'README.md'));

  it.each(['louvainCommunities', 'LOUVAIN_COMMUNITIES_NAME', 'LOUVAIN_COMMUNITIES_VERSION'] as const)('exports %s from the entry and lists it in the API reference', (name) => {
    expect(Object.keys(api)).toContain(name);
    expect(listedNames(readme, '## API reference')).toContain(name);
  });

  it('has a Communities section that states the settings, the input reading, the seed, the findings, the limits and the numbers to read with care', () => {
    const section = (readme.split('\n## Communities')[1] ?? '').split('\n## ')[0] ?? '';
    for (const word of ['louvain_communities', 'seed', 'resolution', 'top', 'undirected', 'self-loop', 'byte-identical', 'summary', 'singletons', 'limit-steps', 'deadline', 'cancelled', '12 decimal places', 'invalid-settings']) {
      expect(section, word).toContain(word);
    }
  });

  it('has a changelog entry', () => {
    expect(read(join(packageFolder, 'CHANGELOG.md'))).toContain('`louvain_communities`');
  });
});

describe('the package metadata and the repository documents', () => {
  const metadata = JSON.parse(read(join(packageFolder, 'package.json'))) as Record<string, unknown>;

  it('is Apache-2.0, a module, exports its two entry points only and depends on the contracts and the three graphology packages of the community algorithm, pinned exactly', () => {
    expect(metadata.license).toBe('Apache-2.0');
    expect(metadata.type).toBe('module');
    expect(metadata.exports).toEqual({ '.': './src/index.ts', './testing': './src/testing/index.ts' });
    expect(metadata.dependencies).toEqual({ '@neburyx-kit/contracts': 'workspace:*', graphology: '0.26.0', 'graphology-communities-louvain': '2.0.2', 'graphology-types': '0.24.8' });
  });

  it('is named in the repository README and CLAUDE.md, and links the versioning guide', () => {
    expect(read(join(repositoryRoot, 'README.md'))).toContain('packages/graph-analysis');
    expect(read(join(repositoryRoot, 'CLAUDE.md'))).toContain('packages/graph-analysis');
    expect(read(join(packageFolder, 'README.md'))).toContain('../../docs/versioning.md');
  });

  it('has a changelog with an Unreleased section', () => {
    expect(read(join(packageFolder, 'CHANGELOG.md'))).toContain('## Unreleased');
  });
});

describe('the fan-in and fan-out section of the README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const section = (readme.split('## Fan-in and fan-out')[1] ?? '').split('\n## ')[0] ?? '';

  it('states the settings, the link rules, the folded edges, the window, the statuses and the labels', () => {
    for (const phrase of ['`minLinks`', '`direction`', '`linkRole`', '`windowStart`', '`windowEnd`', 'An undirected edge is never a link', 'MAX_COUNT_VALUE', '`fan`', '`undetermined`', 'not a detected fan', '`missing-time`', '`member-data-unavailable`', '`sumCounts', '`lowerBound`', 'second algorithm', 'without such an overlap']) expect(section, phrase).toContain(phrase);
  });

  it('describes the algorithms as the code declares them', () => {
    expect(section).toContain(`${api.FAN_IN_OUT_NAME}\` ${api.fanInOut.version}`);
    expect(section).toContain(`${api.FAN_IN_OUT_WINDOWED_NAME}\` ${api.fanInOutWindowed.version}`);
    expect(api.fanInOut.needsMemberData).toBeUndefined();
    expect(api.fanInOutWindowed.needsMemberData).toBe(true);
    expect(api.FAN_DIRECTIONS).toEqual(['in', 'out', 'both']);
    expect(api.fanInOutSettingsSchema).toMatchObject({ required: ['minLinks'], additionalProperties: false });
    expect(api.fanInOutWindowedSettingsSchema).toMatchObject({ anyOf: [{ required: ['windowStart'] }, { required: ['windowEnd'] }] });
  });
});

describe('the rapid movement section of the README', () => {
  const readme = read(join(packageFolder, 'README.md'));
  const section = (readme.split('## Rapid movement')[1] ?? '').split('\n## ')[0] ?? '';

  it('states the settings, what takes part, the matching, the units rule, the folded edges, the amounts and the limits', () => {
    for (const phrase of ['`maxDelaySeconds`', '`MAX_DELAY_SECONDS`', '`minAmount`', '`linkRole`', '`windowStart`', 'An edge with no amount', 'first in first out', 'never converted or added across', 'exact decimals', '`missing-time`', '`member-data-unavailable`', '`inLinks`', '`outLinks`', 'nanoseconds', '1,024']) expect(section, phrase).toContain(phrase);
  });

  it('describes the algorithm as the code declares it', () => {
    expect(section).toContain(`${api.RAPID_MOVEMENT_NAME}\` ${api.rapidMovement.version}`);
    expect(api.rapidMovement.needsMemberData).toBe(true);
    expect(section).toContain(String(api.MAX_DELAY_SECONDS) === '31536000' ? 'one year' : '');
    expect(api.rapidMovementSettingsSchema).toMatchObject({ required: ['maxDelaySeconds'], additionalProperties: false });
  });
});

