import type { TextModel } from '../text-model.ts';
import type { ConformanceRig, ConformanceScenario } from './conformance.ts';
import { createFixtureModel, replyKey, type FixtureReply } from './fixture.ts';

export const SCENARIO_REPLIES: Readonly<Record<ConformanceScenario, FixtureReply>> = {
  'ok-known-usage': { kind: 'ok', text: 'a plan', usage: { state: 'known', inputTokens: 12, outputTokens: 34 } },
  'ok-unknown-usage': { kind: 'ok', text: 'a plan' },
  refused: { kind: 'refused' },
  timeout: { kind: 'failed', code: 'timeout' },
  'rate-limited': { kind: 'failed', code: 'rate-limited' },
  rejected: { kind: 'failed', code: 'rejected' },
  'provider-error': { kind: 'failed', code: 'provider-error' },
  unreachable: { kind: 'failed', code: 'unreachable' },
  'bad-reply': { kind: 'failed', code: 'bad-reply' },
  truncated: { kind: 'failed', code: 'truncated' },
  'model-asks-for-a-tool': { kind: 'failed', code: 'bad-reply' },
};

/**
 * The in-memory adapter: a fixture model that answers each scenario as a conforming adapter must. `overrides` replace a scenario's reply and `wrap` puts another model around the fixture,
 * so a test can show that a wrong adapter fails and that an audited one still passes.
 */
export function createScenarioRig(options: { readonly overrides?: Partial<Record<ConformanceScenario, FixtureReply>>; readonly wrap?: (model: TextModel) => TextModel } = {}): ConformanceRig {
  let next: FixtureReply = SCENARIO_REPLIES['ok-known-usage'];
  const fixture = createFixtureModel({ replies: { [replyKey('conformance', 1)]: () => next } });
  return {
    model: options.wrap === undefined ? fixture : options.wrap(fixture),
    arrange(scenario) {
      next = options.overrides?.[scenario] ?? SCENARIO_REPLIES[scenario];
    },
  };
}
