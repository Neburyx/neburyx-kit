import { resolve } from 'node:path';
import { runArchiveCli } from './archive.ts';
import { runCli } from './cli.ts';
import { emit } from './emit.ts';

const root = resolve(import.meta.dirname, '..', '..', '..');
const args = process.argv.slice(2);
emit(args.length > 0 ? runArchiveCli(root, args) : runCli(root));
