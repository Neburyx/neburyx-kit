// Run from the installed tarball: every entry loads and the shipped local adapter passes the conformance cases over the loopback stub, which sends nothing outside this machine.
const step = async (name, action) => {
  try {
    await action();
  } catch {
    process.stderr.write(`probe failed at: ${name}\n`);
    process.exit(1);
  }
};
await step('entry .', async () => void (await import('@neburyx-kit/llm-providers')));
await step('conformance cases over the stub', async () => {
  const { createLocalModel } = await import('@neburyx-kit/llm-providers');
  const { completion, json, startLocalStub } = await import('@neburyx-kit/llm-providers/testing');
  const { CONFORMANCE_CASES } = await import('@neburyx-kit/llm-runtime/testing');
  const stub = await startLocalStub();
  try {
    const reply = {
      'ok-known-usage': json(200, completion()),
      'ok-unknown-usage': json(200, completion({ usage: undefined })),
      refused: json(200, completion({}, { refusal: 'cannot help', content: '' })),
      timeout: () => undefined,
      'rate-limited': json(429, { error: { type: 'rate_limit_error', message: 'slow down' } }),
      rejected: json(401, { error: { type: 'authentication_error', message: 'no' } }),
      'provider-error': json(500, { error: { type: 'server_error', message: 'broken' } }),
      unreachable: (response) => response.destroy(),
      'bad-reply': json(200, { unexpected: true }),
      truncated: json(200, { ...completion(), choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: 'cut' } }] }),
      'model-asks-for-a-tool': json(200, { ...completion(), choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] } }] }),
    };
    for (const conformanceCase of CONFORMANCE_CASES) {
      await conformanceCase.run({
        model: createLocalModel({ baseUrl: stub.baseUrl, model: 'local-model', limits: { timeoutMs: 1000, maxTokens: 512 } }),
        arrange: (scenario) => {
          stub.reply = reply[scenario];
        },
      });
    }
  } finally {
    await stub.close();
  }
});
