import { edgeSchema, parseNode, type Coverage, type CountLabel, type ElementRef, type EvidenceRef, type ProjectionEdge, type ProjectionNode, type ToolResult } from '@neburyx-kit/contracts';
import type { HostElement, HostEvidence, HostRead } from '@neburyx-kit/grounded-answers';

const textOf = (node: ProjectionNode): string => node.values.flatMap((value) => (value.state === 'present' ? [`${value.key}=${value.text}`] : [`${value.key}=(${value.state})`])).join(' ');
const typeOf = (ref: EvidenceRef): string => ('type' in ref ? ref.type : 'derived');

const countText = (count: CountLabel): string => (count.quality === 'unknown' ? 'unknown' : `${count.quality} ${count.value}`);
const coverageText = (coverage: Coverage): string => `Coverage: retrieved ${countText(coverage.retrieved)}, not retrieved ${countText(coverage.notRetrieved)}, uncounted ${coverage.uncounted}.`;
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([first], [second]) => (first < second ? -1 : first > second ? 1 : 0)).map(([key, item]) => [key, sorted(item)]));
};
/** A reference as one text at every depth, whatever the order its fields were written in. */
const refKey = (ref: ElementRef | EvidenceRef): string => JSON.stringify(sorted(ref));

/**
 * What the host sent the model, kept so an answer can be checked against exactly that. A line enters the kept text the first time it is rendered, under its own key; an element met again keeps its first
 * key and line, and a read or coverage record is kept only once the model has been shown its line.
 */
export function createEvidence() {
  const elements: HostElement[] = [];
  const reads: HostRead[] = [];
  const lines: string[] = [];
  const lineOfRef = new Map<string, string>();
  const pending = new Map<string, HostRead>();
  let nodes = 0;
  let edges = 0;
  let readCount = 0;
  let coverages = 0;

  /** Keeps an element once: a repeat returns the line it already has. */
  const keep = (ref: ElementRef | EvidenceRef, make: () => { readonly element: HostElement }): string => {
    const known = lineOfRef.get(refKey(ref));
    if (known !== undefined) return known;
    const { element } = make();
    elements.push(element);
    lines.push(element.line);
    lineOfRef.set(refKey(ref), element.line);
    return element.line;
  };

  const addNode = (node: ProjectionNode): string =>
    keep(node.ref, () => {
      nodes += 1;
      const key = `n${nodes}`;
      const line = `${key} ${node.ref.entityType} ${node.ref.stableId} ${textOf(node)}`;
      return {
        element: {
          key,
          line,
          ref: node.ref,
          type: node.ref.entityType,
          names: [node.ref.stableId],
          values: node.values.map((value) => ({ key: value.key, text: value.state === 'present' ? value.text : value.state, masked: value.state === 'masked', dataClass: value.state === 'present' ? value.dataClass : 'text' })),
        },
      };
    });

  const addEdge = (edge: ProjectionEdge): string =>
    keep(edge.ref, () => {
      edges += 1;
      const key = `r${edges}`;
      const type = typeOf(edge.ref);
      const line = `${key} ${type} from ${edge.from.stableId} to ${edge.to.stableId}`;
      return { element: { key, line, ref: edge.ref, type, names: [], ends: [[edge.from.entityType, edge.from.stableId], [edge.to.entityType, edge.to.stableId]] } };
    });

  /** Holds the coverage of a result with no element under a key the model can cite, and returns the key. It enters the kept text when rendered. */
  const recordCoverage = (coverage: Coverage): string => {
    coverages += 1;
    const key = `c${coverages}`;
    pending.set(key, { record: { kind: 'coverage', key, coverage }, line: `${key} The search found nothing. ${coverageText(coverage)}` });
    return key;
  };

  /** Holds a read and its coverage under keys of their own, listing the elements the read returned, and returns both keys. They enter the kept text when rendered. */
  const recordRead = (input: { readonly listed: readonly (ElementRef | EvidenceRef)[]; readonly coverage: Coverage }): { readonly readKey: string; readonly coverageKey: string } => {
    readCount += 1;
    coverages += 1;
    const readKey = `s${readCount}`;
    const coverageKey = `c${coverages}`;
    pending.set(readKey, { record: { kind: 'read', key: readKey, listed: [...input.listed], coverage: input.coverage }, line: `${readKey} A read returned ${input.listed.length} elements.` });
    pending.set(coverageKey, { record: { kind: 'coverage', key: coverageKey, coverage: input.coverage }, line: `${coverageKey} ${coverageText(input.coverage)}` });
    return { readKey, coverageKey };
  };

  /** Shows the line of a held record and keeps it; a record already shown is not written twice. */
  const show = (key: string): string | undefined => {
    const held = pending.get(key);
    if (held === undefined) return undefined;
    pending.delete(key);
    reads.push(held);
    lines.push(held.line);
    return held.line;
  };

  const citedKeys = (result: ToolResult & { readonly status: 'ok' | 'partial' }, output: Record<string, unknown>): string[] => {
    const keys = result.citations.flatMap((citation) => (citation.kind === 'read' || citation.kind === 'coverage' ? [citation.key] : []));
    return typeof output['coverageKey'] === 'string' ? [...keys, output['coverageKey']] : keys;
  };

  /** The text the model reads for a tool result: a line for every node and relationship, the read and coverage lines it can cite, then any continuation and what was left out. */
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
      ...citedKeys(result, output).flatMap((key) => {
        const line = show(key);
        return line === undefined ? [] : [line];
      }),
    ];
    const rest = [
      ...(typeof output['continuation'] === 'string' ? [`continuation ${output['continuation']}`] : []),
      ...(result.status === 'partial' ? [`omitted ${result.omitted.map((item) => item.code).join(' ')}`] : []),
    ];
    return [`status ${result.status}`, ...written, ...rest].join('\n');
  };

  const evidence = (): HostEvidence => ({ text: lines.join('\n'), elements, reads });
  return { recordCoverage, recordRead, render, evidence };
}

export type Evidence = ReturnType<typeof createEvidence>;
