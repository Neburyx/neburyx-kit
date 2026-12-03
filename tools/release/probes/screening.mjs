// Run from the installed tarball: every entry loads, a name is screened against a small list, and the shipped matchers pass the matcher contract suite.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
const screening = await import('@neburyx-kit/screening');
await step('entry .', async () => {
  if (typeof screening.screen !== 'function') throw new Error('no screen');
});
await step('screen a name against a list', async () => {
  const list = { listId: 'list-a', version: '1', provenance: { source: 'Invented list', publishedAt: '2026-01-15' }, entries: [{ entryId: 'e1', names: ['Marvelo Quentrix'], identifiers: [] }] };
  const outcome = screening.screen([list], { names: ['marvelo  quentrix'] });
  if (!outcome.ok || outcome.value.matches.length !== 1 || outcome.value.matches[0].score !== 1) throw new Error('no match');
});
await step('matcher contract suite', async () => {
  const { matcherContractFailures, generateScreeningSet } = await import('@neburyx-kit/screening/testing');
  for (const matcher of screening.DEFAULT_MATCHERS) if (matcherContractFailures(matcher).length !== 0) throw new Error('failures');
  if (typeof generateScreeningSet !== 'function') throw new Error('no generator');
});
