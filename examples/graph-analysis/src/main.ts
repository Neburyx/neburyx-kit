import { fileURLToPath } from 'node:url';
import { centralityDemo } from './demos/centrality.ts';
import { communitiesDemo } from './demos/communities.ts';
import { cyclesDemo } from './demos/cycles.ts';
import { fanDemo } from './demos/fan.ts';
import { limitsDemo } from './demos/limits.ts';
import { maskedValuesDemo } from './demos/masked-values.ts';
import { movementDemo } from './demos/movement.ts';
import { routesDemo } from './demos/routes.ts';
import { sharedIdentifiersDemo } from './demos/shared-identifiers.ts';
import type { Demo } from './outcome.ts';
import { report } from './report.ts';
import { createDemoRunner } from './runner.ts';
import { parseSeed } from './seed.ts';

/** Every demo, in the order the entry runs them. */
export const DEMOS: readonly Demo[] = [sharedIdentifiersDemo, maskedValuesDemo, centralityDemo, fanDemo, cyclesDemo, movementDemo, routesDemo, communitiesDemo, limitsDemo];

export interface DemoRunReport {
  readonly text: string;
  /** 0 when every check holds, 1 when one failed, 2 when the seed is not valid. */
  readonly exitCode: 0 | 1 | 2;
}

/** Runs the demos in order and returns what to print and how to exit; nothing is printed here. */
export async function runDemos(demos: readonly Demo[], seedText?: string): Promise<DemoRunReport> {
  let seed: number;
  try {
    seed = parseSeed(seedText);
  } catch (error) {
    return { text: error instanceof Error ? error.message : 'the seed is not valid', exitCode: 2 };
  }
  const runner = createDemoRunner();
  const parts: string[] = [];
  let checks = 0;
  let failed = 0;
  for (const demo of demos) {
    const { outcomes, notes } = await demo.run(runner, seed);
    for (const outcome of outcomes) {
      parts.push(report(outcome));
      checks += outcome.checks.length;
      failed += outcome.checks.filter((check) => !check.ok).length;
    }
    for (const note of notes) parts.push(`note: ${note}`);
  }
  parts.push(`${demos.length} demos, ${checks} checks, ${failed} failed`);
  return { text: parts.join('\n\n'), exitCode: failed === 0 ? 0 : 1 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { text, exitCode } = await runDemos(DEMOS, process.argv[2]);
  process.stdout.write(`${text}\n`);
  process.exitCode = exitCode;
}
