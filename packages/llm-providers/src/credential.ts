/** The resolved credential, given by the host. A function lets a host hand over a changed value at the next call; `undefined`, an empty value or a function that throws is a credential that cannot be used. */
export type CredentialSource = () => string | undefined | Promise<string | undefined>;

/** The credential now, or `undefined` when it cannot be used; the reason is never kept, since it could name a path. */
export async function readCredential(source: CredentialSource): Promise<string | undefined> {
  try {
    const value = (await source())?.trim();
    return value === undefined || value === '' ? undefined : value;
  } catch {
    return undefined;
  }
}
