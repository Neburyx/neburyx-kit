import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ValidateFunction } from 'ajv/dist/2020.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { CountLabel, Projection, ProjectionEdge } from '@neburyx-kit/contracts';
import { generate } from '../generate.ts';
import type { FixtureCase } from '../types.ts';

export const PINNED_SEEDS = [1, 42, 4294967295] as const;

export const casesFor = (seed: number): readonly FixtureCase[] => generate(seed).cases;

export const caseNamed = (seed: number, name: string): FixtureCase => {
  const found = casesFor(seed).find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no case named ${name}`);
  return found;
};

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const SCHEMAS = fileURLToPath(new URL('../../../../schemas', import.meta.url));

export function projectionValidator(): ValidateFunction {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  for (const file of readdirSync(SCHEMAS).filter((name) => name.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(readFileSync(`${SCHEMAS}/${file}`, 'utf8')));
  const validate = ajv.getSchema('https://neburyx-kit.example/schemas/projection');
  if (validate === undefined) throw new Error('the projection schema did not compile');
  return validate;
}

/** The retrieved count by the coverage rule, read from the edges alone: a stored edge is 1, an aggregate its member count, a `via` link its two legs, a derived edge none. */
export function retrievedFromEdges(projection: Projection, scope: string): CountLabel {
  const terms: CountLabel[] = projection.edges.map((edge: ProjectionEdge) => {
    if ('memberCount' in edge) return edge.memberCount;
    if (edge.ref.form === 'stored') return { quality: 'exact', value: 1, scope };
    if (edge.ref.form === 'via') return { quality: 'exact', value: 2, scope };
    return { quality: 'exact', value: 0, scope };
  });
  if (terms.some((term) => term.quality === 'estimated' || term.quality === 'unknown')) return { quality: 'unknown', scope };
  const value = terms.reduce((sum, term) => sum + ('value' in term ? term.value : 0), 0);
  return { quality: terms.some((term) => term.quality === 'lowerBound') ? 'lowerBound' : 'exact', value, scope };
}
