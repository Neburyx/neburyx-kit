import { AnalysisRegistrationError, AnalysisRequestError } from './errors.ts';

/** The limits of a run: counts of whole units, and the deadline in milliseconds. */
export interface Limits {
  readonly maxElements: number;
  readonly maxEdges: number;
  readonly maxPathLength: number;
  readonly maxCycles: number;
  readonly maxSteps: number;
  readonly deadlineMs: number;
}

export type LimitName = keyof Limits;

export const LIMIT_NAMES: readonly LimitName[] = ['maxElements', 'maxEdges', 'maxPathLength', 'maxCycles', 'maxSteps', 'deadlineMs'];

/** Starting figures, not measured ones: a host lowers any of them and can never raise one above its ceiling. */
export const DEFAULT_LIMITS: Limits = {
  maxElements: 2_000,
  maxEdges: 10_000,
  maxPathLength: 4,
  maxCycles: 1_000,
  maxSteps: 1_000_000,
  deadlineMs: 5_000,
};

export const LIMIT_CEILINGS: Limits = {
  maxElements: 10_000,
  maxEdges: 50_000,
  maxPathLength: 8,
  maxCycles: 100_000,
  maxSteps: 50_000_000,
  deadlineMs: 30_000,
};

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

export interface LimitSettings {
  readonly defaults?: Partial<Limits>;
  readonly ceilings?: Partial<Limits>;
}

export interface LimitBounds {
  readonly defaults: Limits;
  readonly ceilings: Limits;
  /** The effective limits of a request: the defaults, with each limit the request sets, none above its ceiling. */
  resolve(requested: unknown): Limits;
}

/** Fixes the defaults and ceilings of a runner; refuses a limit that is not a whole number of at least one, or a default above its ceiling. */
export function createLimitBounds(settings: LimitSettings = {}): LimitBounds {
  const defaults = { ...DEFAULT_LIMITS, ...settings.defaults };
  const ceilings = { ...LIMIT_CEILINGS, ...settings.ceilings };
  for (const name of LIMIT_NAMES) {
    if (!isWhole(ceilings[name])) throw new AnalysisRegistrationError('invalid-limits', `ceilings.${name}`);
    if (!isWhole(defaults[name]) || defaults[name] > ceilings[name]) throw new AnalysisRegistrationError('invalid-limits', `defaults.${name}`);
  }
  return {
    defaults,
    ceilings,
    resolve(requested) {
      if (requested === undefined) return { ...defaults };
      if (typeof requested !== 'object' || requested === null || Array.isArray(requested)) throw new AnalysisRequestError('invalid-limits', 'limits');
      const given = new Map(Object.entries(requested));
      for (const key of given.keys()) if (!LIMIT_NAMES.some((name) => name === key)) throw new AnalysisRequestError('invalid-limits', `limits.${key}`);
      const resolved = { ...defaults };
      for (const name of LIMIT_NAMES) {
        if (!given.has(name)) continue;
        const value: unknown = given.get(name);
        if (!isWhole(value)) throw new AnalysisRequestError('invalid-limits', `limits.${name}`);
        if (value > ceilings[name]) throw new AnalysisRequestError('limit-above-ceiling', `limits.${name}`);
        resolved[name] = value;
      }
      return resolved;
    },
  };
}
