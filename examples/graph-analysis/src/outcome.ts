import type { AnalysisResult } from '@neburyx-kit/contracts';
import type { AnalysisRequest, AnalysisRunner } from '@neburyx-kit/graph-analysis';

/** One comparison of the result with the known answer. */
export interface Check {
  readonly label: string;
  readonly ok: boolean;
}

/** What one run of one algorithm shows: what was asked, what came back, the answer it must give and whether it did. */
export interface Outcome {
  readonly title: string;
  readonly request: AnalysisRequest;
  readonly result: AnalysisResult;
  /** The known answer as lines of text, written before the run from the scenario, never read back from the result. */
  readonly known: readonly string[];
  readonly checks: readonly Check[];
}

/** What a demo gives back: its outcomes in order, and a line for each analysis it chose not to run and why. */
export interface DemoRun {
  readonly outcomes: readonly Outcome[];
  readonly notes: readonly string[];
}

/** A demo runs one or more analyses on the runner it is given; the seed only matters to demos that use a generated case. */
export interface Demo {
  readonly name: string;
  readonly run: (runner: AnalysisRunner, seed: number) => Promise<DemoRun>;
}
