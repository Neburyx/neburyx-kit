// Run from the installed tarball: every entry loads, a synchronous algorithm runs in its worker thread (so the worker modules are shipped), and a cooperative sample meets the algorithm contract suite.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
const analysis = await import('@neburyx-kit/graph-analysis');
const testing = await import('@neburyx-kit/graph-analysis/testing');
await step('louvain in a worker thread', async () => {
  const { buildProjection, node, storedEdge } = testing;
  const projection = buildProjection({ nodes: ['a', 'b', 'c', 'd'].map((id) => node(id)), edges: [storedEdge('e1', 'a', 'b'), storedEdge('e2', 'b', 'c'), storedEdge('e3', 'c', 'a'), storedEdge('e4', 'c', 'd')] });
  const runner = analysis.createAnalysisRunner({ registry: analysis.createAlgorithmRegistry([analysis.louvainCommunities]) });
  const result = await runner.run({ algorithm: analysis.LOUVAIN_COMMUNITIES_NAME, version: analysis.LOUVAIN_COMMUNITIES_VERSION, projection, settings: {}, limits: {} });
  if (result.completion.status !== 'complete' || result.findings.length === 0) throw new Error('not complete');
});
await step('algorithm contract suite', async () => {
  await testing.runAlgorithmContract({ algorithm: testing.degreeSample, settings: { minDegree: 1 } });
});
