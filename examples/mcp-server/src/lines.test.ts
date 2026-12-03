import { describe, expect, it } from 'vitest';
import { MAX_LINE, createLineSplitter } from './lines.ts';

const texts = (events: ReturnType<ReturnType<typeof createLineSplitter>['push']>) => events.map((event) => (event.kind === 'line' ? event.text : 'too-long'));

describe('the line splitter', () => {
  it('drops a line past the limit up to the next newline, reports it once and keeps the next line', () => {
    const splitter = createLineSplitter(10);
    expect(texts(splitter.push('x'.repeat(8)))).toEqual([]);
    expect(texts(splitter.push('x'.repeat(8)))).toEqual(['too-long']);
    expect(texts(splitter.push('x'.repeat(30)))).toEqual([]);
    expect(texts(splitter.push('\nok\n'))).toEqual(['ok']);
  });

  it('keeps no more than the limit in memory for a line that never ends', () => {
    const splitter = createLineSplitter(5);
    const events = Array.from({ length: 1000 }, () => splitter.push('abcdefgh')).flat();
    expect(texts(events)).toEqual(['too-long']);
    expect(texts(splitter.end())).toEqual([]);
  });

  it('frames two lines in one chunk and one line split across chunks, in order', () => {
    const splitter = createLineSplitter();
    expect(texts(splitter.push('one\ntwo\nth'))).toEqual(['one', 'two']);
    expect(texts(splitter.push('ree\n'))).toEqual(['three']);
  });

  it('handles a last line with no newline at the end of input, strips a carriage return and skips empty lines', () => {
    const splitter = createLineSplitter();
    expect(texts(splitter.push('a\r\n\n   \nlast'))).toEqual(['a']);
    expect(texts(splitter.end())).toEqual(['last']);
    expect(texts(splitter.end())).toEqual([]);
  });

  it('has a limit of one mebibyte by default', () => {
    expect(MAX_LINE).toBe(1_048_576);
  });
});
