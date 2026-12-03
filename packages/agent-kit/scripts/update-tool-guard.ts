import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { updateRecord } from '../src/testing/guard-record.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const recordPath = fileURLToPath(new URL('../tool-guard-versions.json', import.meta.url));

const result = updateRecord({
  suitesPassed: () => spawnSync('pnpm', ['exec', 'vitest', 'run', 'packages/agent-kit'], { cwd: root, stdio: 'inherit', env: { ...process.env, AGENT_KIT_UPDATE_TOOL_GUARD: '1' } }).status === 0,
  lockText: readFileSync(`${root}pnpm-lock.yaml`, 'utf8'),
  write: (text) => writeFileSync(recordPath, text),
});
process.stdout.write(result.written ? 'the record of guarded versions was written\n' : `the record is left unchanged:\n${result.problems.join('\n')}\n`);
process.exitCode = result.written ? 0 : 1;
