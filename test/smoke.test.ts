import { describe, expect, it } from 'vitest';

describe('the workspace root', () => {
  it('runs a suite without any package', () => {
    expect(1 + 1).toBe(2);
  });
});
