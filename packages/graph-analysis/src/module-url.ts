/** The URL of a module beside the one at `base`, with the extension of `base`: `.ts` when running from source, `.js` from the packed package. */
export function siblingModuleUrl(name: string, base: string): URL {
  return new URL(`./${name}${base.endsWith('.ts') ? '.ts' : '.js'}`, base);
}
