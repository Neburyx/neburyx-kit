import { edgeSchema, parseNode, type Coverage, type ElementRef, type EvidenceRef, type ProjectionEdge, type ProjectionNode, type ToolResult } from '@neburyx-kit/contracts';
import type { HostElement, HostEvidence, HostRead } from '@neburyx-kit/grounded-answers';

const textOf = (node: ProjectionNode): string => node.values.flatMap((value) => (value.state === 'present' ? [`${value.key}=${value.text}`] : [`${value.key}=(${value.state})`])).join(' ');
const typeOf = (ref: EvidenceRef): string => ('type' in ref ? ref.type : 'derived');

/**
 * What the host sent the model, kept so an answer can be checked against exactly that: the lines it rendered (each with its own key), the element behind each line and the read and coverage records
 * the host stored. The text is what the model read, nothing more.
 */
export function createEvidence() {
  const elements: HostElement[] = [];
  const reads: HostRead[] = [];
  const lines: string[] = [];
  let nodes = 0;
  let edges = 0;
  let readCount = 0;
  let coverages = 0;

  const addNode = (node: ProjectionNode): string => {
    nodes += 1;
    const key = `n${nodes}`;
    const line = `${key} ${node.ref.entityType} ${node.ref.stableId} ${textOf(node)}`;
    elements.push({
      key,
      line,
      ref: node.ref,
      type: node.ref.entityType,
      names: [node.ref.stableId],
      values: node.values.map((value) => ({ key: value.key, text: value.state === 'present' ? value.text : value.state, masked: value.state === 'masked', dataClass: value.state === 'present' ? value.dataClass : 'text' })),
    });
    return line;
  };

  const addEdge = (edge: ProjectionEdge): string => {
    edges += 1;
    const key = `r${edges}`;
    const type = typeOf(edge.ref);
    const line = `${key} ${type} from ${edge.from.stableId} to ${edge.to.stableId}`;
    elements.push({ key, line, ref: edge.ref, type, names: [], ends: [[edge.from.entityType, edge.from.stableId], [edge.to.entityType, edge.to.stableId]] });
    return line;
  };

  /** Keeps the coverage of a result with no element under a key the model can cite, and returns the key. */
  const recordCoverage = (coverage: Coverage): string => {
    coverages += 1;
    const key = `c${coverages}`;
    const line = `${key} The search found nothing.`;
    reads.push({ record: { kind: 'coverage', key, coverage }, line });
    lines.push(line);
    return key;
  };

  /** Keeps a read and its coverage under keys of their own, listing the elements the read returned, and returns both keys. */
  const recordRead = (input: { readonly listed: readonly (ElementRef | EvidenceRef)[]; readonly coverage: Coverage }): { readonly readKey: string; readonly coverageKey: string } => {
    readCount += 1;
    coverages += 1;
    const readKey = `s${readCount}`;
    const coverageKey = `c${coverages}`;
    const readLine = `${readKey} A read returned ${input.listed.length} elements.`;
    const coverageLine = `${coverageKey} The read is complete.`;
    reads.push({ record: { kind: 'read', key: readKey, listed: [...input.listed], coverage: input.coverage }, line: readLine }, { record: { kind: 'coverage', key: coverageKey, coverage: input.coverage }, line: coverageLine });
    lines.push(readLine, coverageLine);
    return { readKey, coverageKey };
  };

  /** The text the model reads for a tool result; every node and relationship gets a line with its own key. */
  const render = (result: ToolResult): string => {
    if (result.status !== 'ok' && result.status !== 'partial') return JSON.stringify({ status: result.status, code: result.code });
    const output: Record<string, unknown> = typeof result.output === 'object' && result.output !== null ? Object.fromEntries(Object.entries(result.output)) : {};
    const written = [
      ...(Array.isArray(output['nodes']) ? output['nodes'] : []).flatMap((item) => {
        const parsed = parseNode(item);
        return parsed.ok ? [addNode(parsed.value)] : [];
      }),
      ...(Array.isArray(output['edges']) ? output['edges'] : []).flatMap((item) => {
        const parsed = edgeSchema.safeParse(item);
        return parsed.success ? [addEdge(parsed.data)] : [];
      }),
    ];
    lines.push(...written);
    const coverageKey = typeof output['coverageKey'] === 'string' ? output['coverageKey'] : undefined;
    const body = coverageKey === undefined ? written : lines.filter((line) => line.startsWith(`${coverageKey} `));
    return [`status ${result.status}`, ...body].join('\n');
  };

  const evidence = (): HostEvidence => ({ text: lines.join('\n'), elements, reads });
  return { recordCoverage, recordRead, render, evidence };
}

export type Evidence = ReturnType<typeof createEvidence>;
