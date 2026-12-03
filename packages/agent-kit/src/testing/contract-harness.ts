import { checkToolResult, compileEmbeddedSchema, parseToolDescriptor, parseToolResult, type ToolDescriptor } from '@neburyx-kit/contracts';
import type { AgentControl } from '../offer.ts';
import { createToolSet, replacementIssues, type ToolImplementation } from '../tool-set.ts';

/** The tool's contract as its owner fixed it: the descriptor and the arguments that must be accepted and refused. */
export interface ContractCases {
  readonly descriptor: unknown;
  readonly valid: readonly Readonly<Record<string, unknown>>[];
  readonly invalid: readonly Readonly<Record<string, unknown>>[];
}

export type ContractFailureCode =
  | 'contract-invalid'
  | 'registration-refused'
  | 'descriptor-changed'
  | 'valid-input-refused'
  | 'invalid-input-reached-run'
  | 'schema-disagreement'
  | 'result-invalid';

export interface ContractFailure {
  readonly code: ContractFailureCode;
  /** The index of the case in `valid` or `invalid`, or the issue code of a refused registration or descriptor change. */
  readonly detail?: string | number;
}

const controlOf = (): AgentControl => ({ stop: false, calls: 0, extra: 0, answerOnly: false, answered: false });

function inputAgrees(contract: ToolDescriptor, tool: ToolImplementation, input: Readonly<Record<string, unknown>>): boolean | undefined {
  const compiled = compileEmbeddedSchema(contract.inputSchema);
  return compiled.ok ? compiled.compiled.check(input) === tool.schema.safeParse(input).success : undefined;
}

/**
 * Lists how a tool fails its contract: a descriptor that changed the name, kind or a schema, arguments that must be accepted but are refused, arguments that must be refused but reach `run`, a Zod schema
 * that disagrees with the contract's input schema, and a result that is not a contract result of the contract's output schema. A replacement runs the cases of the tool it replaces.
 */
export async function toolContractFailures(tool: ToolImplementation, cases: ContractCases): Promise<ContractFailure[]> {
  const contract = parseToolDescriptor(cases.descriptor);
  if (!contract.ok) return [{ code: 'contract-invalid' }];
  const failures: ContractFailure[] = [];
  let runs = 0;
  const counted: ToolImplementation = { ...tool, run: (args, control) => { runs += 1; return tool.run(args, control); } };
  const set = createToolSet();
  const added = set.addStarter(counted);
  if (!added.ok) return added.issues.map((issue) => ({ code: 'registration-refused', detail: issue.code }));
  const own = parseToolDescriptor(tool.descriptor);
  if (own.ok) failures.push(...replacementIssues(contract.value, own.value).map((issue): ContractFailure => ({ code: 'descriptor-changed', detail: issue.code })));
  for (const [index, input] of cases.valid.entries()) {
    const parsed = tool.schema.safeParse(input);
    if (!parsed.success) failures.push({ code: 'valid-input-refused', detail: index });
    else {
      const result = parseToolResult(await tool.run(parsed.data, controlOf()));
      if (!result.ok || checkToolResult(contract.value, result.value).length > 0) failures.push({ code: 'result-invalid', detail: index });
    }
    if (inputAgrees(contract.value, tool, input) === false) failures.push({ code: 'schema-disagreement', detail: index });
  }
  for (const [index, input] of cases.invalid.entries()) {
    const before = runs;
    await set.dispatch({ callId: `invalid-${index}`, name: contract.value.name, args: input }, controlOf());
    if (runs !== before) failures.push({ code: 'invalid-input-reached-run', detail: index });
    if (inputAgrees(contract.value, tool, input) === false) failures.push({ code: 'schema-disagreement', detail: index });
  }
  return failures;
}
