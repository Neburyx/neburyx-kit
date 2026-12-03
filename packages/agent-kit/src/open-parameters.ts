const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const COMBINATORS = ['allOf', 'anyOf', 'oneOf'] as const;

/** A node that can hold an object, not closed, and not leaving its limits to a reference or combinators that are walked on their own. */
function isOpenObject(node: Record<string, unknown>): boolean {
  const mayBeObject = (node['type'] === undefined || node['type'] === 'object') && node['enum'] === undefined && node['const'] === undefined;
  const delegates = node['$ref'] !== undefined || COMBINATORS.some((key) => node[key] !== undefined);
  return mayBeObject && !delegates && node['additionalProperties'] !== false;
}

function walk(node: unknown, path: string): string | undefined {
  if (!isRecord(node)) return undefined;
  if (isOpenObject(node)) return path;
  const at = (part: string): string => (path === '' ? part : `${path}.${part}`);
  for (const key of ['properties', '$defs'] as const) {
    const group = node[key];
    if (!isRecord(group)) continue;
    for (const [name, inner] of Object.entries(group)) {
      const found = walk(inner, at(`${key}.${name}`));
      if (found !== undefined) return found;
    }
  }
  const items = walk(node['items'], at('items'));
  if (items !== undefined) return items;
  for (const key of COMBINATORS) {
    const members = node[key];
    if (!Array.isArray(members)) continue;
    for (const [index, member] of members.entries()) {
      const found = walk(member, at(`${key}.${index}`));
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * The path to the first node of a parameter schema that could let a field through that the schema does not name: a node that can hold an object and whose `additionalProperties` is not `false`.
 * Nodes that point elsewhere (`$ref`, `allOf`, `anyOf`, `oneOf`) are judged by what they point at, and every `$defs` entry is judged. `undefined` when every such node is closed.
 */
export function firstOpenNode(schema: unknown): string | undefined {
  return walk(schema, '');
}
