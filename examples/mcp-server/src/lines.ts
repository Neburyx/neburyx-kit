/** The longest line the server reads, in UTF-16 code units (a starting figure). */
export const MAX_LINE = 1_048_576;

export type LineEvent = { readonly kind: 'line'; readonly text: string } | { readonly kind: 'too-long' };

/**
 * Splits received text into lines. Past the limit it stops keeping text, drops the rest up to the next newline and reports one `too-long` event for that line, so a long line never grows the buffer.
 * It does no I/O: the entry gives it each chunk and reads the events.
 */
export function createLineSplitter(limit: number = MAX_LINE) {
  let buffer = '';
  let dropping = false;

  const push = (chunk: string): LineEvent[] => {
    const events: LineEvent[] = [];
    let rest = chunk;
    while (rest.length > 0) {
      const end = rest.indexOf('\n');
      const part = end === -1 ? rest : rest.slice(0, end);
      if (!dropping) {
        if (buffer.length + part.length > limit) {
          dropping = true;
          buffer = '';
          events.push({ kind: 'too-long' });
        } else {
          buffer += part;
        }
      }
      if (end === -1) break;
      if (!dropping && buffer.trim() !== '') events.push({ kind: 'line', text: buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer });
      buffer = '';
      dropping = false;
      rest = rest.slice(end + 1);
    }
    return events;
  };

  /** What is left when input ends: a last line with no newline. */
  const end = (): LineEvent[] => {
    const left = buffer;
    buffer = '';
    const wasDropping = dropping;
    dropping = false;
    return !wasDropping && left.trim() !== '' ? [{ kind: 'line', text: left.endsWith('\r') ? left.slice(0, -1) : left }] : [];
  };

  return { push, end };
}
