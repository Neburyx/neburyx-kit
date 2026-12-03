import { runAgent, type Budget, type ToolDispatch } from '@neburyx-kit/agent-kit';
import { createHost, type Host } from './host.ts';
import { scriptedModel, type Script } from './script.ts';

export interface PlayOptions {
  readonly host?: Host;
  readonly budget?: Budget;
  readonly maxCalls?: number;
}

/** Runs a script through the loop with a dispatch that counts how often the host was asked and keeps what the model heard last. */
export async function play(script: Script, options: PlayOptions = {}) {
  const host = options.host ?? createHost();
  const heard: string[] = [];
  const replies: string[] = [];
  let dispatched = 0;
  const dispatch: ToolDispatch = (request, control) => {
    dispatched += 1;
    return host.run(request, control).then((reply) => {
      if (request.name === 'answer') replies.push(reply);
      return reply;
    });
  };
  const control = { stop: false, calls: 0, extra: 0, answerOnly: false, answered: false };
  const run = await runAgent({ model: scriptedModel(script, heard), system: 'Answer only from what you read.', user: 'Question?', tools: host.offers(), dispatch, control, maxCalls: options.maxCalls ?? 6, finalTool: 'answer', signal: new AbortController().signal, ...(options.budget === undefined ? {} : { budget: options.budget }) });
  return { run, host, heard, replies, dispatched: () => dispatched };
}
