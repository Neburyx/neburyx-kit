// Run from the installed tarball: every entry loads and the contract suite of the test-set schemas passes over the shipped schemas.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
await step('entry .', async () => void (await import('@neburyx-kit/evals')));
await step('contract suite', async () => {
  const { runEvalContractSuite } = await import('@neburyx-kit/evals/testing');
  if (runEvalContractSuite().length !== 0) throw new Error('problems');
});
