import { createHash } from 'node:crypto';
import type { JsonValue, SemanticIssue } from '@neburyx-kit/contracts';
import type { EvalInputs, EvalLabels, Expectation } from './format.ts';
import { jsonEqual } from './json-equal.ts';

export const RESERVED_LABEL_WORDS = ['label', 'labels', 'expect', 'expected', 'expectation', 'gold', 'truth', 'answer', 'relevant', 'solution'] as const;
export const MIN_LEAK_TEXT_LENGTH = 8;

/** An issue of the pair check; the two unmatched-case codes also name the case. */
export type PairIssue = SemanticIssue & { readonly caseId?: string };

const RESERVED = new Set<string>(RESERVED_LABEL_WORDS);

/** The parts of a label that, found whole inside an input, mean the input was given its answer. */
function secrets(expect: Expectation): JsonValue[] {
  if (expect.kind === 'ranking') return expect.relevant.length > 0 ? [[...expect.relevant]] : [];
  if (expect.kind !== 'value') return [];
  const value = expect.value;
  if (typeof value === 'string') return [...value].length >= MIN_LEAK_TEXT_LENGTH ? [value] : [];
  if (Array.isArray(value)) return value.length > 0 ? [value] : [];
  if (typeof value === 'object' && value !== null) return Object.keys(value).length > 0 ? [value] : [];
  return [];
}

const strings = (list: readonly JsonValue[]): string[] | undefined => {
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') return undefined;
    out.push(item);
  }
  return out.sort();
};

/** Whether a node is a list of text holding the same items as the sorted target, in any order. */
const sameSet = (node: JsonValue, sortedTarget: readonly string[]): boolean => {
  if (!Array.isArray(node) || node.length !== sortedTarget.length) return false;
  const own = strings(node);
  return own !== undefined && own.every((item, index) => item === sortedTarget[index]);
};

function leaks(node: JsonValue, path: string, target: JsonValue, sortedTarget: readonly string[] | undefined, found: string[]): void {
  if (sortedTarget === undefined ? jsonEqual(node, target) : sameSet(node, sortedTarget)) found.push(path);
  if (Array.isArray(node)) node.forEach((item, index) => leaks(item, `${path}.${index}`, target, sortedTarget, found));
  else if (typeof node === 'object' && node !== null) for (const [key, item] of Object.entries(node)) leaks(item, `${path}.${key}`, target, sortedTarget, found);
}

function reservedKeys(node: JsonValue, path: string, found: string[]): void {
  if (Array.isArray(node)) node.forEach((item, index) => reservedKeys(item, `${path}.${index}`, found));
  else if (typeof node === 'object' && node !== null) {
    for (const [key, item] of Object.entries(node)) {
      if (RESERVED.has(key.toLowerCase())) found.push(`${path}.${key}`);
      reservedKeys(item, `${path}.${key}`, found);
    }
  }
}

/**
 * Whether a set's inputs and labels belong together and no label is inside an input: the same set id, a label for every case and a case for every label,
 * no reserved label word as a key at any depth of an input, and no input that holds a label's value, text or relevant list whole. Issues name a code and a path, never a value.
 */
export function checkEvalPair(inputs: EvalInputs, labels: EvalLabels): readonly PairIssue[] {
  const issues: PairIssue[] = [];
  if (inputs.setId !== labels.setId) issues.push({ code: 'set-mismatch', path: 'setId' });
  const caseIds = new Set(inputs.cases.map((item) => item.id));
  const byCase = new Map(labels.labels.map((item) => [item.caseId, item.expect] as const).reverse());
  labels.labels.forEach((item, index) => {
    if (!caseIds.has(item.caseId)) issues.push({ code: 'label-without-case', path: `labels.${index}.caseId`, caseId: item.caseId });
  });
  inputs.cases.forEach((item, index) => {
    const base = `cases.${index}.input`;
    const expect = byCase.get(item.id);
    if (expect === undefined) issues.push({ code: 'case-without-label', path: `cases.${index}.id`, caseId: item.id });
    const found: string[] = [];
    reservedKeys(item.input, base, found);
    if (expect !== undefined) for (const target of secrets(expect)) leaks(item.input, base, target, expect.kind === 'ranking' && Array.isArray(target) ? strings(target) : undefined, found);
    for (const path of [...new Set(found)]) issues.push({ code: 'label-in-input', path });
  });
  return issues;
}

/** The SHA-256, in lower-case hex, of the UTF-8 bytes of the parts sorted by code unit and joined by a newline; the same parts in any order give the same hash. */
export function setHash(parts: readonly string[]): string {
  return createHash('sha256').update([...parts].sort().join('\n'), 'utf8').digest('hex');
}
