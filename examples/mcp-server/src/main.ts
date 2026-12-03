import { createHost } from './host.ts';
import { createLineSplitter, type LineEvent } from './lines.ts';

const { server } = createHost();
const splitter = createLineSplitter();
let pending: Promise<void> = Promise.resolve();

const write = (text: string): Promise<void> => new Promise((resolve) => process.stdout.write(`${text}\n`, () => resolve()));

/** Answers each event after every earlier one has been answered and written, so replies come in the order the lines arrived. */
const take = (events: readonly LineEvent[]): void => {
  for (const event of events) {
    pending = pending.then(async () => {
      const reply = event.kind === 'line' ? await server.handle(event.text) : server.tooLong();
      if (reply !== undefined) await write(reply);
    });
  }
};

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => take(splitter.push(chunk)));
process.stdin.on('end', () => take(splitter.end()));
