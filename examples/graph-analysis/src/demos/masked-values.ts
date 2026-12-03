import { generate } from '@neburyx-kit/graph-fixtures';
import type { Demo } from '../outcome.ts';
import { listOf, sorted, stableIdOf, stableIds } from '../refs.ts';
import { SHARED_SETTINGS } from './shared-identifiers.ts';

export const maskedValuesDemo: Demo = {
  name: 'masked-values',
  run: async (runner, seed) => {
    const fixture = generate(seed).cases.find((entry) => entry.name === 'masked-values');
    if (fixture === undefined) throw new Error('the generator has no masked-values case');
    const request = { algorithm: 'shared_identifiers', version: '1.0.0', settings: SHARED_SETTINGS, projection: fixture.projection };
    const result = await runner.run(request);
    const wanted = fixture.expected.sharedByValue ?? [];
    const skipped = fixture.expected.skippedValues ?? { masked: 0, unavailable: 0 };
    const count = (code: string): number => {
      const entry = result.skipped.find((item) => item.code === code);
      return entry?.count.quality === 'exact' ? entry.count.value : -1;
    };
    const valueGroups = result.findings.filter((finding) => finding.payload['basis'] === 'value');
    const printed = result.findings.flatMap((finding) => (typeof finding.payload['value'] === 'string' ? [finding.payload['value']] : []));
    const unshared = fixture.projection.nodes.flatMap((node) => node.values?.flatMap((value) => (value.state === 'present' && value.key === 'value' && !wanted.some((group) => group.value === value.text) ? [value.text] : [])) ?? []);
    const known = [
      ...wanted.map((group) => `one value group: identifiers ${group.identifier.join(', ')} hold the present value shared by actors ${sorted(group.actors).join(', ')}`),
      'no node group: every identifier node is joined to one actor',
      `skipped: masked-value exact ${skipped.masked}, unavailable-value exact ${skipped.unavailable} (never grouped)`,
      'the only value text in the findings is that group\'s present value',
    ];
    const checks = [
      { label: 'the findings are exactly the case\'s value group', ok: JSON.stringify(valueGroups.map((finding) => ({ identifiers: stableIds(listOf(finding.payload, 'identifiers')), actors: sorted(stableIds(listOf(finding.payload, 'actors'))) }))) === JSON.stringify(wanted.map((group) => ({ identifiers: [...group.identifier], actors: sorted(group.actors) }))) },
      { label: 'there is no node group', ok: result.findings.every((finding) => finding.payload['basis'] === 'value') },
      { label: 'the masked-value count is the case\'s', ok: count('masked-value') === skipped.masked },
      { label: 'the unavailable-value count is the case\'s', ok: count('unavailable-value') === skipped.unavailable },
      { label: 'the only value text in the findings is the expected group\'s present value', ok: JSON.stringify(printed) === JSON.stringify(wanted.map((group) => group.value)) && unshared.every((text) => !JSON.stringify(result.findings).includes(text)) },
      { label: 'no finding lists an identifier node whose value was masked or unavailable', ok: result.findings.every((finding) => listOf(finding.payload, 'identifiers').every((ref) => wanted.some((group) => group.identifier.includes(stableIdOf(ref))))) },
    ];
    return { outcomes: [{ title: `Masked values are never grouped (seed ${seed})`, request, result, known, checks }], notes: [] };
  },
};
