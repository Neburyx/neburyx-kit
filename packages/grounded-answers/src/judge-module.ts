import type { CheckModule } from './check-runner.ts';
import { siblingModuleUrl } from './module-url.ts';

/** The module a worker loads to judge sentences, and the function it calls: `judgeInput`, which takes one `JudgeInput` and returns a `Judged`. */
export const JUDGE_MODULE: CheckModule = { url: siblingModuleUrl('worker-result', import.meta.url).href, exportName: 'judgeInput' };
