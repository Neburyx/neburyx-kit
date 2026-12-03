import type { ContractIssue, ToolDescriptor } from '@neburyx-kit/contracts';

export const NAME_CHANGED_CODE = 'name-changed';
export const KIND_CHANGED_CODE = 'kind-changed';
export const MAJOR_REQUIRED_CODE = 'major-required';
export const VERSION_LOWERED_CODE = 'version-lowered';

interface Version {
  readonly core: readonly [number, number, number];
  readonly prerelease: readonly string[];
}

function parseVersion(text: string): Version {
  const [withoutBuild = ''] = text.split('+');
  const [core = '', ...rest] = withoutBuild.split('-');
  const [major = 0, minor = 0, patch = 0] = core.split('.').map(Number);
  return { core: [major, minor, patch], prerelease: rest.length === 0 ? [] : rest.join('-').split('.') };
}

const isNumeric = (identifier: string): boolean => /^[0-9]+$/.test(identifier);

function compareIdentifiers(left: string, right: string): number {
  if (isNumeric(left) && isNumeric(right)) return Math.sign(Number(left) - Number(right));
  if (isNumeric(left)) return -1;
  if (isNumeric(right)) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Semantic Versioning 2.0.0 precedence: build metadata is ignored and a version with a prerelease is lower than the same version without one. */
function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = Math.sign((a.core[index] ?? 0) - (b.core[index] ?? 0));
    if (difference !== 0) return difference;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) return Math.sign(b.prerelease.length - a.prerelease.length);
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const x = a.prerelease[index];
    const y = b.prerelease[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const difference = compareIdentifiers(x, y);
    if (difference !== 0) return difference;
  }
  return 0;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Whether two descriptors carry the same input and output schemas, whatever the order of the keys. */
export function sameSchemas(previous: ToolDescriptor, next: ToolDescriptor): boolean {
  return canonicalJson(previous.inputSchema) === canonicalJson(next.inputSchema) && canonicalJson(previous.outputSchema) === canonicalJson(next.outputSchema);
}

/** What stops `next` from being the next version of `previous`: another name or kind, a changed schema without a higher major version, or a lower version. Nothing listed means it may follow. */
export function checkVersionChange(previous: ToolDescriptor, next: ToolDescriptor): ContractIssue[] {
  const issues: ContractIssue[] = [];
  if (previous.name !== next.name) issues.push({ path: 'name', code: NAME_CHANGED_CODE });
  if (previous.kind !== next.kind) issues.push({ path: 'kind', code: KIND_CHANGED_CODE });
  if (!sameSchemas(previous, next)) {
    if ((parseVersion(next.version).core[0] ?? 0) <= (parseVersion(previous.version).core[0] ?? 0)) issues.push({ path: 'version', code: MAJOR_REQUIRED_CODE });
  } else if (compareVersions(next.version, previous.version) < 0) {
    issues.push({ path: 'version', code: VERSION_LOWERED_CODE });
  }
  return issues;
}
