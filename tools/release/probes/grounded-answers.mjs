// Run from the installed tarball: every entry loads, a sentence that cites a line the text holds is kept and one that cites nothing is removed, and the check runs in a worker thread (so the worker modules are shipped).
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
const answers = await import('@neburyx-kit/grounded-answers');
const text = {
  text: 'n1: Basket A (id a1)',
  keys: new Map([['n1', 'entity']]),
  lines: new Map([['n1', 'Basket A (id a1)']]),
  inexactCounts: [],
  unknownCountKeys: new Set(),
  readKeys: new Set(),
};
await step('judge sentences', async () => {
  const judged = answers.judgeSentences([{ text: 'Basket A is listed.', cites: ['n1'] }, { text: 'Basket B is listed.', cites: [] }], text);
  if (judged.kept.length !== 1 || judged.removed !== 1) throw new Error('wrong result');
});
await step('check in a worker thread', async () => {
  const runner = answers.createCheckRunner({ thresholdMs: -1, maxWorkers: 1 });
  const check = { name: 'probe', inline: answers.judgeInput, module: answers.JUDGE_MODULE, parse: answers.parseJudged };
  const input = { sentences: [{ text: 'Basket A is listed.', cites: ['n1'] }], text };
  const first = await runner.run(check, input, { timeoutMs: 10000 });
  const second = await runner.run(check, input, { timeoutMs: 10000 });
  if (first.status !== 'done' || second.status !== 'done' || second.value.kept.length !== 1) throw new Error('no worker result');
});
