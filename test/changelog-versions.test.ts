import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Why a changelog does not match its manifest version, or nothing when it does. A version of 0.0.0 has no release yet and needs no heading. */
export function versionHeadingProblems(version: string, changelog: string): string[] {
  const lines = changelog.split('\n');
  const problems: string[] = [];
  if (lines[0] !== '# Changelog') problems.push('the first line is not "# Changelog"');
  if (!lines.includes('## Unreleased')) problems.push('there is no "## Unreleased" heading');
  if (version === '0.0.0') return problems;
  const heading = lines.find((line) => line.startsWith(`## ${version} - `));
  if (heading === undefined) return [...problems, `there is no "## ${version} - <date>" heading`];
  const date = ISO_DATE.exec(heading.slice(`## ${version} - `.length));
  const [year, month, day] = [Number(date?.[1]), Number(date?.[2]), Number(date?.[3])];
  const valid = date !== null && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!valid) problems.push(`the date of the heading for ${version} is not a valid ISO date`);
  if (lines.indexOf('## Unreleased') > lines.indexOf(heading)) problems.push('the "## Unreleased" heading is not above the release headings');
  return problems;
}

describe('the changelog of a released version', () => {
  it('names the manifest version with a valid ISO date, for every package', () => {
    const folders = readdirSync(join(repoRoot, 'packages'), { withFileTypes: true }).filter((entry) => entry.isDirectory());
    expect(folders).toHaveLength(8);
    for (const folder of folders) {
      const manifest = JSON.parse(readFileSync(join(repoRoot, 'packages', folder.name, 'package.json'), 'utf8')) as { version: string };
      expect({ folder: folder.name, problems: versionHeadingProblems(manifest.version, readFileSync(join(repoRoot, 'packages', folder.name, 'CHANGELOG.md'), 'utf8')) }).toEqual({ folder: folder.name, problems: [] });
    }
  });

  const good = '# Changelog\n\n## Unreleased\n\n## 0.1.0 - 2026-12-03\n\n### Added\n\n- A line.\n';

  it('accepts a good changelog, one with new lines under Unreleased after the release, and a version with no release yet', () => {
    expect(versionHeadingProblems('0.1.0', good)).toEqual([]);
    expect(versionHeadingProblems('0.1.0', good.replace('## Unreleased\n', '## Unreleased\n\n- A later change.\n'))).toEqual([]);
    expect(versionHeadingProblems('0.0.0', '# Changelog\n\n## Unreleased\n')).toEqual([]);
  });

  it.each([
    ['a version with no heading', '0.2.0', good, /no "## 0\.2\.0/],
    ['a date that is not valid', '0.1.0', good.replace('2026-12-03', '2026-13-45'), /not a valid ISO date/],
    ['a date in another form', '0.1.0', good.replace('2026-12-03', '3 December 2026'), /not a valid ISO date/],
    ['no Unreleased heading', '0.1.0', good.replace('## Unreleased\n\n', ''), /no "## Unreleased"/],
    ['a wrong first line', '0.1.0', good.replace('# Changelog', 'Changes'), /first line/],
    ['the release above Unreleased', '0.1.0', '# Changelog\n\n## 0.1.0 - 2026-12-03\n\n## Unreleased\n', /not above/],
  ])('reports %s', (_label, version, changelog, problem) => {
    expect(versionHeadingProblems(version, changelog).join('\n')).toMatch(problem);
  });
});
