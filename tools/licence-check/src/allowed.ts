import type { InstalledTree } from './installed.ts';
import type { LicenceException } from './exceptions.ts';
import { EXCEPTIONS_FILE } from './exceptions.ts';
import { identityOfKey, type ProjectLock } from './lockfile.ts';
import { MISSING_LICENCE, type NoticeEntry } from './notice.ts';
import type { Reach } from './scope.ts';
import { evaluateLicence } from './spdx.ts';
import type { Violation } from './violation.ts';

export interface AllowedInput {
  readonly lock: ProjectLock;
  readonly tree: InstalledTree;
  readonly noticeEntries: readonly NoticeEntry[];
  readonly scopes: ReadonlyMap<string, Reach>;
  readonly exceptions: readonly LicenceException[];
  readonly refusedNames: ReadonlySet<string>;
}

function declaredLicence(input: AllowedInput, identity: string): string | undefined {
  const installed = input.tree.installed.get(identity)?.[0];
  if (installed !== undefined) return installed.licence ?? MISSING_LICENCE;
  return input.noticeEntries.find((entry) => entry.identity === identity)?.licence;
}

function dependentsOf(lock: ProjectLock, identity: string): Set<string> {
  const found = new Set<string>();
  for (const snapshot of lock.snapshots.values()) {
    if (snapshot.identity !== identity && snapshot.edges.some((edge) => identityOfKey(edge).identity === identity)) found.add(snapshot.identity);
  }
  // A workspace package that depends on it directly is a dependent too, named by its importer path.
  for (const importer of lock.importers.values()) {
    if ([...importer.production, ...importer.development].some((key) => identityOfKey(key).identity === identity)) found.add(`importer ${importer.path}`);
  }
  return found;
}

/** The path of a listed package must be exactly the one the line names: each step has the next as its only dependent, so a new path to the package fails the check. */
function routeViolation(lock: ProjectLock, identity: string, via: readonly string[]): string | undefined {
  const chain = [...via, identity];
  for (let index = chain.length - 1; index > 0; index -= 1) {
    const dependents = [...dependentsOf(lock, chain[index] ?? '')];
    if (dependents.length !== 1 || dependents[0] !== chain[index - 1]) return `is reached through a path other than ${chain.join(' > ')}`;
  }
  return lock.packages.has(chain[0] ?? '') ? undefined : `names a path that starts at ${chain[0]}, which is not in the resolved tree`;
}

export function checkAllowedLicences(input: AllowedInput): Violation[] {
  const violations: Violation[] = [];
  const excepted = new Map(input.exceptions.map((entry) => [entry.identity, entry]));
  const used = new Set<string>();
  for (const [identity, entry] of input.lock.packages) {
    if (input.refusedNames.has(entry.name)) violations.push({ subject: identity, message: 'is a refused package, whatever licence it declares' });
    const licence = declaredLicence(input, identity);
    if (licence === undefined) continue;
    if (licence === MISSING_LICENCE) {
      violations.push({ subject: identity, message: 'declares no licence' });
      continue;
    }
    const evaluation = evaluateLicence(licence);
    if (evaluation.verdict === 'allowed') continue;
    if (evaluation.verdict === 'listed') {
      if (excepted.get(identity)?.licence !== licence) violations.push({ subject: identity, message: `licence ${licence} is allowed only for an exact package version listed in ${EXCEPTIONS_FILE}, and this one is not` });
      else {
        used.add(identity);
        const route = routeViolation(input.lock, identity, excepted.get(identity)?.via ?? []);
        if (route !== undefined) violations.push({ subject: identity, message: route });
      }
      continue;
    }
    if (evaluation.verdict === 'copyleft') violations.push({ subject: identity, message: `licence ${licence} is copyleft and is refused` });
    else if (evaluation.verdict === 'invalid') violations.push({ subject: identity, message: `licence ${licence} cannot be allowed: ${evaluation.reason}` });
    else if (excepted.get(identity)?.licence !== licence) violations.push({ subject: identity, message: `licence ${licence} is weak copyleft and has no entry in ${EXCEPTIONS_FILE} for exactly that licence` });
    else {
      used.add(identity);
      const reach = input.scopes.get(identity);
      if (reach?.scope === 'runtime') violations.push({ subject: identity, message: `is excepted but reachable from production dependencies: ${reach.via.join(' > ')}` });
      else if (reach === undefined) violations.push({ subject: identity, message: 'is excepted but no development path to it was found in the lockfile, so it is not proven development-only' });
    }
  }
  for (const entry of input.exceptions) {
    const subject = `${EXCEPTIONS_FILE} line ${entry.line}`;
    if (!input.lock.packages.has(entry.identity)) violations.push({ subject, message: `names ${entry.identity}, which is not in the resolved tree` });
    else if (!used.has(entry.identity)) violations.push({ subject, message: `names ${entry.identity}, whose licence is not ${entry.licence}` });
  }
  return violations;
}
