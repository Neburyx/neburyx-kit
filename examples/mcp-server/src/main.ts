import { createHost } from './host.ts';
import { createLineSplitter, type LineEvent } from './lines.ts';

/** Lines waiting for an answer before input is paused. */
const MAX_QUEUED = 64;

const { server } = createHost();
const splitter = createLineSplitter();
let pending: Promise<void> = Promise.resolve();
let queued = 0;
let closed = false;

/** A client that closes its end of the pipe is not an error: the server stops quietly and writes nothing to standard error. */
const stop = (): void => {
  closed = true;
  process.stdin.pause();
};

const write = (text: string): Promise<void> => (closed ? Promise.resolve() : new Promise((resolve) => process.stdout.write(`${text}\n`, () => resolve())));

/** Answers each event after every earlier one has been answered and written, so replies come in the order the lines arrived. */
const take = (events: readonly LineEvent[]): void => {
  for (const event of events) {
    queued += 1;
    if (queued >= MAX_QUEUED) process.stdin.pause();
    pending = pending.then(async () => {
      const reply = event.kind === 'line' ? await server.handle(event.text) : server.tooLong();
      if (reply !== undefined) await write(reply);
      queued -= 1;
      if (queued < MAX_QUEUED && !closed) process.stdin.resume();
    });
  }
};

process.stdout.on('error', stop);
process.stdin.on('error', stop);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => take(splitter.push(chunk)));
process.stdin.on('end', () => take(splitter.end()));
