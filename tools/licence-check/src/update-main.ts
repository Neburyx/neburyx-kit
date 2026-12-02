import { resolve } from 'node:path';
import { emit } from './emit.ts';
import { runUpdate } from './update.ts';

emit(runUpdate(resolve(import.meta.dirname, '..', '..', '..'), process.argv.slice(2)));
