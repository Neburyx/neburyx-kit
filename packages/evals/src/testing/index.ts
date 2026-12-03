import { fileURLToPath } from 'node:url';
import { runHarness, type HarnessOptions, type HarnessProblem } from '@neburyx-kit/contracts/testing';
import { EVAL_SHAPES } from '../shapes.ts';

export type { HarnessOptions, HarnessProblem };
export { EVAL_SHAPES };

/** The folder of the test-set schemas and their fixtures, as shipped with the package or as in the checkout. */
export const EVAL_SCHEMAS_FOLDER = fileURLToPath(new URL('../../schemas', import.meta.url));

/** Runs the contract suite on the test-set schemas and shapes unless the caller gives its own; it returns the problems and never a fixture value. */
export function runEvalContractSuite(options: Partial<HarnessOptions> = {}): HarnessProblem[] {
  return runHarness({ folder: options.folder ?? EVAL_SCHEMAS_FOLDER, shapes: options.shapes ?? EVAL_SHAPES });
}
