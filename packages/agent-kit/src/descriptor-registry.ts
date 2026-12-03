import { parseToolDescriptor, type ContractIssue, type ToolDescriptor } from '@neburyx-kit/contracts';

/** The registry's answer to a descriptor: held, or refused with the contract's issues or a code of its own. */
export type RegisterResult = { readonly ok: true; readonly descriptor: ToolDescriptor } | { readonly ok: false; readonly issues: readonly ContractIssue[] };

export const DUPLICATE_NAME_CODE = 'duplicate-name';

export interface DescriptorRegistry {
  /** Parses the value as a tool descriptor of any of the three kinds and holds it by name; a value the contract refuses, or a name already held, is refused and nothing changes. */
  register(input: unknown): RegisterResult;
  get(name: string): ToolDescriptor | undefined;
  /** The descriptors held, in name order. */
  list(): readonly ToolDescriptor[];
}

/** An empty in-memory registry of tool descriptors. It holds no implementation and opens no connection. */
export function createDescriptorRegistry(): DescriptorRegistry {
  const held = new Map<string, ToolDescriptor>();
  return {
    register(input) {
      const parsed = parseToolDescriptor(input);
      if (!parsed.ok) return parsed;
      if (held.has(parsed.value.name)) return { ok: false, issues: [{ path: 'name', code: DUPLICATE_NAME_CODE }] };
      held.set(parsed.value.name, parsed.value);
      return { ok: true, descriptor: parsed.value };
    },
    get: (name) => held.get(name),
    list: () => [...held.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  };
}
