export class ProviderSettingError extends Error {
  override readonly name = 'ProviderSettingError';
}

/** The URL of a service, or a setting error that names the setting and never holds the value. */
export function parseServiceUrl(value: string, setting: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ProviderSettingError(`${setting} is not a URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new ProviderSettingError(`${setting} must use http or https`);
  if (parsed.username !== '' || parsed.password !== '') throw new ProviderSettingError(`${setting} must not hold user information`);
  if (value.includes('?') || value.includes('#')) throw new ProviderSettingError(`${setting} must hold no query or fragment`);
  return parsed;
}

/** The origin and the path prefix of a service URL, with no trailing slash, so that a path joins to it with one slash. */
export function serviceBase(parsed: URL): string {
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/u, '')}`;
}
