// Run from the installed tarball: every entry loads and every conformance case passes over the in-memory rig.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
await step('entry .', async () => void (await import('@neburyx-kit/llm-runtime')));
await step('conformance cases', async () => {
  const { CONFORMANCE_CASES, createScenarioRig } = await import('@neburyx-kit/llm-runtime/testing');
  if (CONFORMANCE_CASES.length === 0) throw new Error('no cases');
  for (const conformanceCase of CONFORMANCE_CASES) await conformanceCase.run(createScenarioRig());
});
