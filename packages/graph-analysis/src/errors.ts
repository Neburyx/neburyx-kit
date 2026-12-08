export type RegistrationErrorCode = 'duplicate-algorithm' | 'invalid-algorithm' | 'invalid-schema' | 'unsupported-schema' | 'invalid-limits';
export type RequestErrorCode = 'unknown-algorithm' | 'invalid-settings' | 'invalid-projection' | 'invalid-limits' | 'limit-above-ceiling';
export type FaultErrorCode = 'invalid-result' | 'finding-count-scope' | 'finding-evidence' | 'finding-payload' | 'stop-count-exact' | 'mixed-count-scope' | 'worker-failed';

const message = (what: string, code: string, path: string): string => `${what}: ${code} at ${path === '' ? 'the request' : path}`;

/** Thrown when a registry or runner is built with something it cannot serve. The message holds a code and a path, never a value. */
export class AnalysisRegistrationError extends Error {
  readonly code: RegistrationErrorCode;
  readonly path: string;
  constructor(code: RegistrationErrorCode, path: string) {
    super(message('analysis registration failed', code, path));
    this.name = 'AnalysisRegistrationError';
    this.code = code;
    this.path = path;
  }
}

/** Thrown when a request is wrong: nothing was run. The message holds a code and a path, never a value. */
export class AnalysisRequestError extends Error {
  readonly code: RequestErrorCode;
  readonly path: string;
  constructor(code: RequestErrorCode, path: string) {
    super(message('analysis request refused', code, path));
    this.name = 'AnalysisRequestError';
    this.code = code;
    this.path = path;
  }
}

/** Thrown when a registered algorithm, or the worker that ran it, produced something the result rules refuse. No result is returned. */
export class AnalysisFaultError extends Error {
  readonly code: FaultErrorCode;
  readonly path: string;
  constructor(code: FaultErrorCode, path: string) {
    super(message('analysis fault', code, path));
    this.name = 'AnalysisFaultError';
    this.code = code;
    this.path = path;
  }
}
