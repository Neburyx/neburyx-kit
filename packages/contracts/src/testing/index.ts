import { CONTRACT_SHAPES } from '../shapes.ts';
import { runHarness, type HarnessOptions, type HarnessProblem } from './harness.ts';
import { defaultSchemasFolder, UnreadableJsonError } from './schema-files.ts';

export { runHarness } from './harness.ts';
export type { HarnessOptions, HarnessProblem } from './harness.ts';
export { createAjv, compileShape, defaultSchemasFolder, listFixtures, listSchemaFiles } from './schema-files.ts';
export type { Fixture, SchemaFile } from './schema-files.ts';

/** Runs the contract suite on the shipped schemas and shapes unless the caller gives its own; it returns the problems and never a fixture value. */
export function runContractSuite(options: Partial<HarnessOptions> = {}): HarnessProblem[] {
  try {
    return runHarness({ folder: options.folder ?? defaultSchemasFolder(), shapes: options.shapes ?? CONTRACT_SHAPES });
  } catch (error) {
    if (error instanceof UnreadableJsonError) return [{ shape: error.shape, message: `${error.file} is not valid JSON` }];
    throw error;
  }
}
