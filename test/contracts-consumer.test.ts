import { COUNT_SCOPES, parseCountLabel, type CountLabel, type CountScope } from '@neburyx-kit/contracts';
import { expect, it } from 'vitest';

it('parses a count through the package name', () => {
  const scope: CountScope = COUNT_SCOPES.input;
  const result = parseCountLabel({ quality: 'exact', value: 2, scope });
  expect(result.ok).toBe(true);
  const label: CountLabel | undefined = result.ok ? result.value : undefined;
  expect(label?.quality).toBe('exact');
});
