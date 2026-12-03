/** Thrown for input the scorers refuse: a value that is not JSON, a bad option, a bad comparator. The code is stable; the message never holds a value. `detail` names a case or a group by its id when that helps. */
export class EvalError extends Error {
  readonly code: string;
  readonly detail?: string;

  constructor(code: string, message: string, detail?: string) {
    super(message);
    this.name = 'EvalError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}
