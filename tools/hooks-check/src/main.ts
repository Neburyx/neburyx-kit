import { accessSync, constants, statSync } from 'node:fs';
import { join } from 'node:path';
import { runCases } from './cases.ts';
import { git, KIT_ROOT, removeTemporaryFolders } from './disposable.ts';

const STAGES = ['pre-commit', 'commit-msg', 'pre-push'] as const;
const INSTALL_HINT = 'run scripts/install-hooks.sh <path-to-private-hooks>';

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function installationProblem(): string | undefined {
  const hooksPath = git(KIT_ROOT, ['config', '--local', '--get', 'core.hooksPath']).output.trim();
  const privatePath = git(KIT_ROOT, ['config', '--local', '--get', 'neburyx-kit.privateHooksPath']).output.trim();
  if (hooksPath === '' || privatePath === '') return 'the hooks are not installed here';
  if (hooksPath !== join(KIT_ROOT, '.githooks')) return `core.hooksPath is ${hooksPath}, not this repo's .githooks`;
  for (const stage of STAGES) {
    if (!isExecutable(join(hooksPath, stage))) return `the wrapper hook ${stage} is missing or not executable`;
    if (!isExecutable(join(privatePath, stage))) return `the private hook ${stage} is missing or not executable at the configured path`;
  }
  try {
    accessSync(join(hooksPath, 'lib.sh'), constants.R_OK);
    return statSync(join(hooksPath, 'lib.sh')).isFile() ? undefined : 'the wrapper helper lib.sh is missing or not readable';
  } catch {
    return 'the wrapper helper lib.sh is missing or not readable';
  }
}

const problem = installationProblem();
if (problem !== undefined) {
  process.stderr.write(`check:hooks: ${problem}; ${INSTALL_HINT}\n`);
  process.exit(1);
}

const results = runCases();
removeTemporaryFolders();
let failed = 0;
for (const result of results) {
  process.stdout.write(`${result.passed ? 'ok  ' : 'FAIL'} ${result.name}: ${result.detail}\n`);
  if (!result.passed) failed++;
}
if (failed > 0) {
  if (results.some((result) => result.group === 'further' && !result.passed)) process.stderr.write('check:hooks: a further private family is not covered by the private hooks yet\n');
  process.exit(1);
}
