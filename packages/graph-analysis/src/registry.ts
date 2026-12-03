import { checkEmbeddedSchema, compileEmbeddedSchema, nameSchema, semverSchema, type CompiledSchema } from '@neburyx-kit/contracts';
import type { Algorithm } from './algorithm.ts';
import { AnalysisRegistrationError } from './errors.ts';

export interface RegisteredAlgorithm {
  readonly algorithm: Algorithm;
  readonly settings: CompiledSchema;
}

export interface AlgorithmRegistry {
  find(name: string, version: string): RegisteredAlgorithm | undefined;
}

const keyOf = (name: string, version: string): string => JSON.stringify([name, version]);

/** Registers algorithms by name and version. Refuses a duplicate, a name or version outside the contract and a settings schema outside the supported subset. */
export function createAlgorithmRegistry(algorithms: readonly Algorithm[]): AlgorithmRegistry {
  const byKey = new Map<string, RegisteredAlgorithm>();
  algorithms.forEach((algorithm, index) => {
    const at = `algorithms.${index}`;
    const hasModule = algorithm.kind === 'cooperative' || (algorithm.module.url !== '' && algorithm.module.exportName !== '');
    if (!hasModule || !nameSchema.safeParse(algorithm.name).success || !semverSchema.safeParse(algorithm.version).success) throw new AnalysisRegistrationError('invalid-algorithm', at);
    const issue = checkEmbeddedSchema(algorithm.settingsSchema)[0];
    if (issue !== undefined) throw new AnalysisRegistrationError(issue.code, `${at}.settingsSchema.${issue.path}`);
    const compiled = compileEmbeddedSchema(algorithm.settingsSchema);
    if (!compiled.ok) throw new AnalysisRegistrationError('invalid-schema', `${at}.settingsSchema`);
    const key = keyOf(algorithm.name, algorithm.version);
    if (byKey.has(key)) throw new AnalysisRegistrationError('duplicate-algorithm', at);
    byKey.set(key, { algorithm, settings: compiled.compiled });
  });
  return { find: (name, version) => byKey.get(keyOf(name, version)) };
}
