import { readInside } from './contained.ts';
import { CheckCouldNotRun } from './errors.ts';
import { checkPins, publishablePeers, readWorkspaceManifests, resolvesPeersFromWorkspaceRoot } from './pins.ts';
import { checkExceptedArtifacts } from './artifacts.ts';
import { checkAllowedLicences } from './allowed.ts';
import { readExceptions, readRefusedNames } from './exceptions.ts';
import { readInstalledTree } from './installed.ts';
import { checkLicenceFile } from './licence-file.ts';
import { parseLockfile } from './lockfile.ts';
import { checkHeader, HEADER_FILE, MISSING_LICENCE, readNotice } from './notice.ts';
import { classifyScopes } from './scope.ts';
import type { Violation } from './violation.ts';

export const LOCKFILE = 'pnpm-lock.yaml';

export interface CheckResult {
  readonly violations: readonly Violation[];
  readonly packageCount: number;
}

export function runCheck(root: string): CheckResult {
  const lockfileText = readInside(root, LOCKFILE);
  if (lockfileText === undefined) throw new CheckCouldNotRun(`${LOCKFILE} is missing`);
  const lock = parseLockfile(lockfileText);
  const manifests = readWorkspaceManifests(root);
  const tree = readInstalledTree(root, lock, manifests.map((manifest) => manifest.folder));
  const { notice, violations: noticeViolations } = readNotice(root);
  const violations: Violation[] = [...checkLicenceFile(root), ...tree.violations, ...noticeViolations];
  for (const [identity, instances] of tree.installed) {
    const licences = new Set(instances.map((instance) => instance.licence));
    if (licences.size > 1) violations.push({ subject: identity, message: `its installed copies declare different licences (${[...licences].map((licence) => licence ?? 'none').join(', ')})` });
  }
  if (notice?.hasSection === true) {
    const listed = new Set(notice.entries.map((entry) => entry.identity));
    for (const identity of lock.packages.keys()) if (!listed.has(identity)) violations.push({ subject: identity, message: 'is in the resolved tree but has no entry in NOTICE' });
    for (const entry of notice.entries) {
      if (!lock.packages.has(entry.identity)) {
        violations.push({ subject: entry.identity, message: 'is listed in NOTICE but is not in the resolved tree' });
        continue;
      }
      const declared = tree.installed.get(entry.identity)?.[0];
      if (declared !== undefined && (declared.licence ?? MISSING_LICENCE) !== entry.licence) violations.push({ subject: entry.identity, message: `NOTICE says ${entry.licence} but the installed package declares ${declared.licence ?? MISSING_LICENCE}` });
    }
    const expectedHeader = readInside(root, HEADER_FILE);
    if (expectedHeader === undefined) throw new CheckCouldNotRun(`${HEADER_FILE} is missing`);
    violations.push(...checkHeader(notice.header, expectedHeader));
  }
  const { exceptions, violations: exceptionViolations } = readExceptions(root);
  violations.push(...exceptionViolations);
  violations.push(...checkAllowedLicences({ lock, tree, noticeEntries: notice?.entries ?? [], scopes: classifyScopes(lock, publishablePeers(manifests), resolvesPeersFromWorkspaceRoot(root)), exceptions, refusedNames: readRefusedNames(root) }));
  violations.push(...checkExceptedArtifacts(root, lock, exceptions));
  violations.push(...checkPins(manifests, lock));
  return { violations, packageCount: lock.packages.size };
}
