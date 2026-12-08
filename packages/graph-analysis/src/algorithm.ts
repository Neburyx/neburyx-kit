import type { Limits } from './limits.ts';
import type { AlgorithmModule } from './worker-runner.ts';
import type { CountLabel, Finding, IncompleteLink, JsonObject, ProjectionEdge, ProjectionNode, PropertyValue } from '@neburyx-kit/contracts';

export type PresentValue = Extract<PropertyValue, { state: 'present' }>;

/** A node with its canonical key. */
export type PreparedNode = ProjectionNode & { readonly id: string };

/** An edge with its canonical key and its multiplicity: an aggregate's `memberCount` unchanged, and exactly one relationship for every other edge. */
export type PreparedEdge = ProjectionEdge & { readonly id: string; readonly multiplicity: CountLabel };

/** What an algorithm reads: nodes and edges in a fixed order, so the order the host listed them in cannot change a result. */
export interface AnalysisInput {
  readonly nodes: readonly PreparedNode[];
  readonly edges: readonly PreparedEdge[];
  readonly incompleteLinks: readonly IncompleteLink[];
}

/** The time an edge was seen: one instant for a single edge, the first and last for an aggregate. */
export interface TimeSpan {
  readonly first: string;
  readonly last: string;
}

/** Something that holds values: a node or an edge. */
export interface ValueOwner {
  readonly id: string;
  readonly values?: readonly PropertyValue[] | undefined;
}

/** The only way an algorithm reads a value or a time, which is how a skip is counted once. */
export interface AlgorithmContext {
  readonly read: {
    /** The present value of `key` on the owner. A masked or unavailable value gives none and is counted as skipped, and so does a text cut to a limit (counted as `unavailable-value`). A key the owner does not hold gives none and is not counted. */
    value(owner: ValueOwner, key: string): PresentValue | undefined;
    /** The time of an edge; none, counted as `missing-time`, when the edge does not hold it. */
    time(edge: PreparedEdge): TimeSpan | undefined;
  };
  /** The effective limits of the run. An algorithm bounds its own search by `maxPathLength` and reports reaching it. */
  readonly limits: Limits;
  /** Counts units of work; false once the run is past `maxSteps`, when the algorithm stops and reports `limit-steps`. */
  step(count?: number): boolean;
  /** Counts one cycle enumerated; false once past `maxCycles`, when the algorithm stops and reports `limit-cycles`. */
  cycle(): boolean;
  /** Called between bounded batches of work: yields to the event loop when a slice has passed, and throws to stop the run when it is cancelled or past its deadline. The throw is not to be caught. */
  checkpoint(): Promise<void>;
}

/** What an algorithm returns; the runner builds the rest of the result. */
export interface AlgorithmOutput {
  readonly findings: readonly Finding[];
  /** What the algorithm did not do because it reached a limit, with a count of it when it can label one. */
  readonly notDone?: readonly { readonly code: LimitStopCode; readonly count?: CountLabel }[];
  /** False when the findings so far are not worth returning: the run is then refused with the first code of `notDone`, and `findings` is empty. */
  readonly usable?: boolean;
}

export const LIMIT_STOP_CODES = ['limit-path-length', 'limit-cycles', 'limit-steps'] as const;
export type LimitStopCode = (typeof LIMIT_STOP_CODES)[number];

/** An algorithm that calls the context between bounded batches of work and so can be stopped from the same thread. */
export interface CooperativeAlgorithm {
  readonly kind: 'cooperative';
  readonly name: string;
  readonly version: string;
  /** A JSON Schema of the supported subset with `type: 'object'`; settings are validated against it before the algorithm runs. */
  readonly settingsSchema: JsonObject;
  /** True when the algorithm needs the physical members of every folded edge; an aggregate without complete member data is then left out and counted. */
  readonly needsMemberData?: boolean;
  /** With `needsMemberData`: an aggregate without complete member data is kept folded, for the algorithm to count by its observed span, instead of being left out. */
  readonly foldedBySpan?: boolean;
  readonly run: (input: AnalysisInput, settings: JsonObject, context: AlgorithmContext) => Promise<AlgorithmOutput>;
}

/** An algorithm with no way to be stopped from inside: it runs in a worker thread the runner can terminate. Its module exports a function made with `defineSynchronous`. */
export interface SynchronousAlgorithm {
  readonly kind: 'synchronous';
  readonly name: string;
  readonly version: string;
  readonly settingsSchema: JsonObject;
  readonly needsMemberData?: boolean;
  readonly foldedBySpan?: boolean;
  readonly module: AlgorithmModule;
}

export type Algorithm = CooperativeAlgorithm | SynchronousAlgorithm;
