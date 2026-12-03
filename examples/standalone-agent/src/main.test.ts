import { describe, expect, it } from 'vitest';
import { runExample } from './report.ts';

describe('the example run', () => {
  it('prints a cited answer, the evidence it cites and the audit records', async () => {
    const text = await runExample();
    expect(text).toContain('end: answered');
    expect(text).toContain('The thing item-1 has alpha red. [n1]');
    expect(text).toContain('n1 thing item-1 alpha=red beta=north');
    expect(text).toContain('success');
  });
});
