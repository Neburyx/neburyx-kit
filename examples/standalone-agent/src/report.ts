import { createMemorySink } from './audit.ts';
import { createHost } from './host.ts';
import { play } from './play.ts';
import { answer, elementCitation, search } from './script.ts';
import type { AuditEvent } from '@neburyx-kit/contracts';

/** Runs the scripted turn (a search, then a cited answer) and returns the text the example prints. */
export async function runExample(): Promise<string> {
  const sink = createMemorySink();
  const { run, host } = await play([[search('alpha', 'red')], [answer([{ text: 'The thing item-1 has alpha red.', citations: [elementCitation('item-1')] }])]], { host: createHost({ sink }) });
  const kept = host.answer.value()?.sentences ?? [];
  const events: readonly AuditEvent[] = sink.events;
  const lines = [`end: ${run.end}`, 'answer:', ...kept.map((sentence) => `  ${sentence.text} [${sentence.cites.join(', ')}]`), 'evidence:', ...host.evidence.evidence().text.split('\n').map((line) => `  ${line}`), 'audit:', ...events.map((event) => `  ${event.result} ${JSON.stringify(event.detail)}`)];
  return `${lines.join('\n')}\n`;
}
