import { runContractSuite } from './index.ts';

const args = process.argv.slice(2);
const flag = args.indexOf('--schemas');
const folder = flag === -1 ? undefined : args[flag + 1];
const problems = runContractSuite(folder === undefined ? {} : { folder });
for (const problem of problems) process.stderr.write(`${problem.shape}: ${problem.message}\n`);
process.stdout.write(problems.length === 0 ? 'contract suite: no problems\n' : `contract suite: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n`);
process.exit(problems.length === 0 ? 0 : 1);
