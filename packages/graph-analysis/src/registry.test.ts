import { describe, expect, it } from 'vitest';
import { AnalysisRegistrationError } from './errors.ts';
import { createAlgorithmRegistry } from './registry.ts';
import { degreeSample } from './testing/sample-algorithms.ts';

const code = (algorithms: Parameters<typeof createAlgorithmRegistry>[0]): unknown => {
  try {
    createAlgorithmRegistry(algorithms);
    return undefined;
  } catch (error) {
    return error instanceof AnalysisRegistrationError ? { code: error.code, path: error.path } : error;
  }
};

describe('the algorithm registry', () => {
  it('refuses a duplicate name and version and names where', () => {
    expect(code([degreeSample, degreeSample])).toEqual({ code: 'duplicate-algorithm', path: 'algorithms.1' });
  });

  it('accepts another version of the same name', () => {
    expect(createAlgorithmRegistry([degreeSample, { ...degreeSample, version: '1.1.0' }]).find('sample_degree', '1.1.0')).toBeDefined();
  });

  it('refuses a name or a version outside the contract', () => {
    expect(code([{ ...degreeSample, name: 'Not A Name' }])).toEqual({ code: 'invalid-algorithm', path: 'algorithms.0' });
    expect(code([{ ...degreeSample, version: '1.0' }])).toEqual({ code: 'invalid-algorithm', path: 'algorithms.0' });
  });

  it('refuses a settings schema that is not a schema or uses a keyword outside the subset', () => {
    expect(code([{ ...degreeSample, settingsSchema: { type: 'array' } }])).toEqual({ code: 'invalid-schema', path: 'algorithms.0.settingsSchema.type' });
    expect(code([{ ...degreeSample, settingsSchema: { type: 'object', if: {} } }])).toEqual({ code: 'unsupported-schema', path: 'algorithms.0.settingsSchema.if' });
  });

  it('finds nothing for a name or version that is not registered', () => {
    const registry = createAlgorithmRegistry([degreeSample]);
    expect(registry.find('sample_degree', '2.0.0')).toBeUndefined();
    expect(registry.find('other', '1.0.0')).toBeUndefined();
  });
});
