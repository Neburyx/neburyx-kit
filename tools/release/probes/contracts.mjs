// Run from the installed tarball: every entry loads and the contract suite passes. A failure names the step and never a value.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
await step('entry .', async () => void (await import('@neburyx-kit/contracts')));
await step('contract suite', async () => {
  const { runContractSuite } = await import('@neburyx-kit/contracts/testing');
  if (runContractSuite().length !== 0) throw new Error('problems');
});
