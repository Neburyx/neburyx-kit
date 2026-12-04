import './framework-guard-load.ts';
import { createDeepAgent } from 'deepagents';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import { ToolInvocationError, createMiddleware, tool } from 'langchain';
import type { BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { withoutEarlierThinking, withoutThinking, type ToolChatModel } from '@neburyx-kit/llm-runtime';
import { MODEL_CALLS, TOOL_CALLS, type Budget } from './budget.ts';
import { clearTracingVariables } from './framework-guard.ts';
import { ToolInputParsingException } from '@langchain/core/tools';
import type { AgentControl, RefusalReason, ToolDispatch, ToolOffer, ToolRefusal } from './offer.ts';
import { registerProfiles } from './profiles.ts';
import { fitRequest, nameOf, textOf, toolText } from './request-fit.ts';

export interface AgentRunOptions {
  readonly model: ToolChatModel;
  readonly system: string;
  readonly user: string;
  /** The tools the model is offered: exactly these, and no other name is ever dispatched. */
  readonly tools: readonly ToolOffer[];
  /** Answers each request for a tool. */
  readonly dispatch: ToolDispatch;
  readonly control: AgentControl;
  /** The model calls the turn may make; on the last one only `finalTool` is offered. */
  readonly maxCalls: number;
  readonly finalTool: string;
  readonly signal: AbortSignal;
  /**
   * Called, and awaited, for each call the loop refuses without asking `dispatch` (a name that is not offered, arguments that do not fit, a read after the calls were kept for the answer, a read the budget refuses, a call after the turn
   * was stopped), in order with the dispatches of the same response and before the model reads the fixed sentence. A hook that throws or rejects ends the turn like a dispatch that throws: no further model call, and the error is thrown from `runAgent`.
   */
  readonly onRefused?: (refusal: ToolRefusal) => void | Promise<void>;
  /** The host's counters for this turn (and the run it belongs to): a model call spends `modelCalls` before it is made and a tool request other than the final tool spends `toolCalls` before the host is asked. */
  readonly budget?: Budget;
  /** Called with the text of each model request as it will be sent (the system prompt deepagents assembled, the messages and the tools offered), before it counts as a call; false ends the turn without the call. */
  readonly beforeCall?: (request: { readonly system: string; readonly messages: readonly string[]; readonly tools: string }) => boolean;
  /** Called with the number of reads that stay in a request that was sent without its newest reads, before that request is sent: the caller takes every later read back from what it keeps. */
  readonly onTrim?: (kept: number) => void;
}

/** How a turn ended; a turn that ended any way but `answered` holds no answer. */
export type AgentEnd = 'answered' | 'refused' | 'budget' | 'stopped' | 'call-limit' | 'no-tool-call';

export interface AgentRun {
  /** How the turn ended, by the first of these that holds: `answered`, `refused` (`beforeCall` refused a request), `budget`, `stopped` (`control.stop` was set without an answer), `call-limit`, `no-tool-call` (the model replied without asking for a tool). */
  readonly end: AgentEnd;
  /** The tool names offered in each model request, in order. */
  readonly offered: readonly (readonly string[])[];
  /**
   * The tool names deepagents assembled for each model request, read by the first custom middleware before deepagents' own exclusion middleware and before the loop's filter: what the framework would offer with no guard.
   * Middleware in the tail of deepagents runs inside it, so a tool added there is seen only in `offered` and in the tools the model is bound to.
   */
  readonly assembled: readonly (readonly string[])[];
  readonly called: readonly { readonly name: string; readonly args: unknown }[];
  readonly modelCalls: number;
  /** Whether `beforeCall` ended the turn by refusing a request. */
  readonly refused: boolean;
  /** Whether a request that did not fit was sent without its newest reads (the oldest are kept, the call offers the final tool only). */
  readonly trimmed: boolean;
  /** That the model asked for a read after the last call was kept for the final tool: the call limit cut its reading short. */
  readonly reserveRefused: boolean;
  /** The number of read results that a request sent replaced by `SUPERSEDED_TEXT`, each counted once. */
  readonly stubbed: number;
}

const END_TEXT = 'Done.';
const NOT_AVAILABLE_TEXT = 'This tool is not available now.';
const TOOL_LIMIT_TEXT = 'The limit on reads for this turn is reached. Give the answer now.';
const STOPPED_TEXT = 'Not run: the turn has ended.';
const BAD_ARGUMENTS_TEXT = 'The arguments did not fit this tool. Call it again with exactly its values.';
/** The graph steps one model call can take with deepagents' own middleware, and a few spare; the call limit, not the framework's recursion limit, ends a turn. */
const RECURSION_PER_CALL = 6;
const RECURSION_SPARE = 10;

/**
 * One deepagents turn over exactly the tools given. The model is offered only those tools (deepagents' own are filtered out of every request), and a call to any other name is refused before the host is asked, so the
 * answer-only last call cannot read. Calls of one model response run one after another. The turn ends when the model calls no tool, when a dispatch or a limit sets `control.stop`, or at the call limit; an error a
 * dispatch throws is thrown from here, never handed to the model; the text the model writes is not returned.
 */
export async function runAgent(options: AgentRunOptions): Promise<AgentRun> {
  clearTracingVariables();
  registerProfiles();
  const allowed = new Set(options.tools.map((entry) => entry.name));
  const called: { name: string; args: unknown }[] = [];
  const offered: string[][] = [];
  const assembled: string[][] = [];
  const stubbed = new Set<string>();
  const startRan: number[] = [];
  let reserveRefused = false;
  let failure: { readonly error: unknown } | undefined;
  let queue: Promise<void> = Promise.resolve();
  let modelCalls = 0;
  let refused = false;
  let callLimitReached = false;
  let budgetReached = false;
  let trimmed = false;
  let previousTools: string | undefined;
  let readsRun = 0;
  let hookFailed = false;
  let refusalNumber = 0;
  // a hook that fails ends the turn like a dispatch that throws; once it has failed, no later call reports
  const report = async (reason: RefusalReason, callId: string | undefined, name: string | undefined): Promise<void> => {
    if (options.onRefused === undefined || hookFailed) return;
    refusalNumber += 1;
    try {
      await options.onRefused({ callId: callId ?? `refused-${refusalNumber}`, reason, ...(name === undefined ? {} : { name }) });
    } catch (error) {
      hookFailed = true;
      failure ??= { error };
      options.control.stop = true;
    }
  };
  const reserved = (): boolean => options.control.answerOnly || modelCalls + options.control.extra >= options.maxCalls;
  const structured: StructuredToolInterface[] = options.tools.map(
    (entry) =>
      tool(
        (args: Record<string, unknown>, config) => {
          // the calls of one model response are run one after another, so that a stop set by one is seen by the next
          const result = queue.then(async () => {
            if (options.control.stop) {
              await report('turn-stopped', config?.toolCall?.id, entry.name);
              return STOPPED_TEXT;
            }
            if (entry.name !== options.finalTool && options.budget?.spend(TOOL_CALLS).ok === false) {
              options.control.answerOnly = true;
              await report('tool-limit', config?.toolCall?.id, entry.name);
              return TOOL_LIMIT_TEXT;
            }
            called.push({ name: entry.name, args });
            if (entry.name !== options.finalTool) readsRun += 1;
            try {
              return await options.dispatch({ callId: config?.toolCall?.id ?? entry.name, name: entry.name, args }, options.control);
            } catch (error) {
              failure ??= { error };
              options.control.stop = true;
              return STOPPED_TEXT;
            }
          });
          // a failure is kept in `failure` and thrown after the turn; the chain only has to go on
          queue = result.then(() => undefined);
          return result;
        },
        { name: entry.name, description: entry.description, schema: entry.schema },
        // the tool helper's type does not carry the schema's own, which the structured tool interface accepts
      ) as unknown as StructuredToolInterface,
  );
  const limits = createMiddleware({
    name: 'TurnLimits',
    wrapModelCall: async (request, handler) => {
      if (options.control.stop) return new AIMessage(END_TEXT);
      if (modelCalls + options.control.extra >= options.maxCalls) {
        callLimitReached = true;
        return new AIMessage(END_TEXT);
      }
      assembled.push(request.tools.map(nameOf).sort());
      const lastCall = options.control.answerOnly || modelCalls + 1 + options.control.extra >= options.maxCalls;
      const tools = request.tools.filter((entry) => (lastCall ? nameOf(entry) === options.finalTool : allowed.has(nameOf(entry))));
      const system = textOf(request.systemMessage.content);
      // what is sent: a call whose list of tools differs from the one before carries no thinking block, any other carries the last reply's
      const sentOf = (messages: readonly BaseMessage[], toolList: readonly unknown[]): BaseMessage[] => (previousTools !== undefined && previousTools !== toolList.map(nameOf).sort().join(',') ? withoutThinking(messages) : withoutEarlierThinking(messages));
      const fits = (messages: readonly BaseMessage[], toolList: readonly unknown[]): boolean =>
        options.beforeCall?.({ system, messages: sentOf(messages, toolList).map((message) => textOf(message.content)), tools: toolList.map(toolText).join('\n') }) ?? true;
      const fitted = fitRequest({ messages: request.messages, tools, finalOnly: request.tools.filter((entry) => nameOf(entry) === options.finalTool), finalTool: options.finalTool, fits, readsRun, startRan });
      if (fitted.kind === 'refused') {
        refused = true;
        options.control.stop = true;
        return new AIMessage(END_TEXT);
      }
      if (options.budget?.spend(MODEL_CALLS).ok === false) {
        budgetReached = true;
        options.control.stop = true;
        return new AIMessage(END_TEXT);
      }
      if (fitted.keptReads !== undefined) {
        trimmed = true;
        options.onTrim?.(fitted.keptReads);
      }
      if (fitted.finalOnly) options.control.answerOnly = true;
      for (const id of fitted.replaced) stubbed.add(id);
      modelCalls += 1;
      startRan.push(readsRun);
      options.control.calls = modelCalls;
      const offeredNow = fitted.tools.map(nameOf).sort().join(',');
      offered.push(offeredNow === '' ? [] : offeredNow.split(','));
      // a thinking block is bound to the list of tools it was made with, so a call whose list differs from the one before carries none
      const changed = previousTools !== undefined && previousTools !== offeredNow;
      previousTools = offeredNow;
      const sentMessages = fitted.messages === request.messages ? request.messages : [...fitted.messages];
      return handler({ ...request, tools: [...fitted.tools], messages: changed || sentMessages !== request.messages ? withoutThinking(sentMessages) : sentMessages });
    },
    wrapToolCall: async (request, handler) => {
      const { name, id } = request.toolCall;
      // a read the model asked for after the calls were kept for the answer: the call limit cut the reading short
      if (allowed.has(name) && reserved() && name !== options.finalTool) reserveRefused = true;
      // a refusal is reported on the same queue as the dispatches, so the host sees the calls of a response in order
      const refuse = (reason: RefusalReason, content: string): Promise<ToolMessage> => {
        const result = queue.then(async () => {
          await report(reason, id, allowed.has(name) ? name : undefined);
          return new ToolMessage({ content, tool_call_id: id ?? name, name });
        });
        queue = result.then(() => undefined);
        return result;
      };
      if (!allowed.has(name)) return refuse('unknown-tool', NOT_AVAILABLE_TEXT);
      if (reserved() && name !== options.finalTool) return refuse('reserved-for-answer', NOT_AVAILABLE_TEXT);
      // arguments that do not fit are refused here, in the order of the response, before the framework would throw for them later
      const offer = options.tools.find((entry) => entry.name === name);
      if (offer !== undefined && !offer.schema.safeParse(request.toolCall.args).success) return refuse('invalid-arguments', BAD_ARGUMENTS_TEXT);
      try {
        return await handler(request);
      } catch (error) {
        // a call whose arguments do not fit the tool is told so in a fixed sentence: the error of the framework holds a trace and local paths; only the framework's own input error is reported as that refusal
        // the framework wraps the error of the tool; the error inside is the one to read
        if ((ToolInvocationError.isInstance(error) ? error.toolError : error) instanceof ToolInputParsingException) return refuse('invalid-arguments', BAD_ARGUMENTS_TEXT);
        return new ToolMessage({ content: BAD_ARGUMENTS_TEXT, tool_call_id: id ?? name, name });
      }
    },
  });
  const agent = createDeepAgent({ model: options.model, tools: structured, systemPrompt: options.system, middleware: [limits] });
  try {
    await agent.invoke({ messages: [{ role: 'user', content: options.user }] }, { signal: options.signal, recursionLimit: options.maxCalls * RECURSION_PER_CALL + RECURSION_SPARE });
  } catch (error) {
    throw failure?.error ?? error;
  }
  if (failure !== undefined) throw failure.error;
  const end: AgentEnd = options.control.answered ? 'answered' : refused ? 'refused' : budgetReached ? 'budget' : options.control.stop ? 'stopped' : callLimitReached ? 'call-limit' : 'no-tool-call';
  return { end, offered, assembled, called, modelCalls, refused, trimmed, reserveRefused, stubbed: stubbed.size };
}
