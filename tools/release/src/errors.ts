export class PackError extends Error {
  readonly step: string;

  constructor(step: string, message: string) {
    super(`${step}: ${message}`);
    this.name = 'PackError';
    this.step = step;
  }
}
