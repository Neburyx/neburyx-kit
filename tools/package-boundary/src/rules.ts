export type PackageKind = 'core' | 'provider';

export const PROVIDER_PACKAGE_NAME = '@neburyx-kit/llm-providers';
export const PACKAGE_SCOPE = '@neburyx-kit/';
export const PRODUCT_SCOPE = '@neburyx/';

export const NETWORK_MODULES = ['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns'] as const;
export const FILE_AND_PROCESS_MODULES = ['fs', 'child_process'] as const;
// Built-in modules that exist only under the node: prefix (a bare name is an unrelated npm package).
export const NODE_PREFIX_ONLY_FILE_MODULES = ['sqlite'] as const;
export const SDK_MODULES = ['@anthropic-ai/sdk', 'openai', '@langchain/anthropic', '@langchain/openai'] as const;
export const NETWORK_GLOBALS = ['fetch', 'XMLHttpRequest', 'WebSocket'] as const;
export const CREDENTIAL_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;
export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'] as const;

export function moduleBase(specifier: string): string {
  return specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier;
}

export function matchesModule(specifier: string, names: readonly string[]): boolean {
  const base = moduleBase(specifier);
  return names.some((name) => base === name || base.startsWith(`${name}/`));
}

export function matchesNodePrefixOnly(specifier: string, names: readonly string[]): boolean {
  return specifier.startsWith('node:') && names.some((name) => moduleBase(specifier) === name);
}

export function isProductImport(specifier: string): boolean {
  return specifier.startsWith(PRODUCT_SCOPE);
}

export function isTestSupportPath(path: string): boolean {
  return /(^|\/)testing(\/|$)/.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}
