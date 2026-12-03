/** The version of the folding rules below. A package that reuses them pins it, so a change to a rule is visible. */
export const NORMALIZATION_VERSION = 1;

const fold = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/gu, 'ss');

/** The words of a name: compatibility forms and accents folded, case folded, every run of characters that are not letters or digits a separator. Total on any string. */
export function normalizeName(text: string): readonly string[] {
  return fold(text).split(/[^\p{L}\p{N}]+/u).filter((token) => token !== '');
}

/** An identifier with the same folding, keeping only letters and digits. Total on any string. */
export function normalizeIdentifier(text: string): string {
  return fold(text).replace(/[^\p{L}\p{N}]/gu, '');
}
