import { CheckCouldNotRun } from './errors.ts';

export type YamlNode = YamlMap | readonly string[] | string;
export interface YamlMap {
  readonly [key: string]: YamlNode;
}

interface Line {
  readonly indent: number;
  readonly text: string;
  readonly number: number;
}

export function isMap(node: YamlNode | undefined): node is YamlMap {
  return typeof node === 'object' && !Array.isArray(node);
}

function unquote(text: string): string {
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replaceAll("''", "'");
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1);
  return text;
}

function readLines(text: string): Line[] {
  const lines: Line[] = [];
  text.split('\n').forEach((raw, index) => {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) return;
    if (raw.includes('\t')) throw new CheckCouldNotRun(`pnpm-lock.yaml line ${index + 1} holds a tab, which the lockfile reader does not know`);
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, text: raw.trim(), number: index + 1 });
  });
  return lines;
}

const KEY_LINE = /^('(?:[^']|'')+'|"[^"]+"|[^\s:'"][^\s:]*):(?: (.*))?$/;

function splitKey(line: Line): { key: string; value: string | undefined } {
  const match = KEY_LINE.exec(line.text);
  if (!match?.[1]) throw new CheckCouldNotRun(`pnpm-lock.yaml line ${line.number} has a shape the lockfile reader does not know`);
  const raw = match[2] === undefined ? undefined : match[2].trim();
  const value = raw !== undefined && !raw.startsWith("'") && !raw.startsWith('"') ? raw.replace(/\s+#.*$/, '') : raw;
  return { key: unquote(match[1]), value };
}

function parseBlock(lines: readonly Line[], start: number, indent: number): { node: YamlNode; next: number } {
  const first = lines[start];
  if (first === undefined) return { node: {}, next: start };
  if (first.text.startsWith('- ')) {
    const items: string[] = [];
    let position = start;
    while (position < lines.length && lines[position]?.indent === indent && lines[position]?.text.startsWith('- ')) {
      items.push(unquote((lines[position]?.text ?? '').slice(2).trim()));
      position += 1;
    }
    return { node: items, next: position };
  }
  const entries: Record<string, YamlNode> = Object.create(null);
  let position = start;
  while (position < lines.length) {
    const line = lines[position];
    if (line === undefined || line.indent < indent) break;
    if (line.indent > indent) throw new CheckCouldNotRun(`pnpm-lock.yaml line ${line.number} is indented in a way the lockfile reader does not know`);
    const { key, value } = splitKey(line);
    if (key in entries) throw new CheckCouldNotRun(`pnpm-lock.yaml line ${line.number} repeats the key ${key}`);
    position += 1;
    if (value === '{}') {
      entries[key] = {};
      continue;
    }
    if (value !== undefined && value !== '') {
      entries[key] = unquote(value);
      continue;
    }
    const child = lines[position];
    if (child !== undefined && child.indent > indent) {
      const parsed = parseBlock(lines, position, child.indent);
      entries[key] = parsed.node;
      position = parsed.next;
    } else {
      entries[key] = {};
    }
  }
  return { node: entries, next: position };
}

export function parseYamlSubset(text: string): YamlMap {
  const lines = readLines(text);
  const { node, next } = parseBlock(lines, 0, lines[0]?.indent ?? 0);
  if (next < lines.length || !isMap(node)) throw new CheckCouldNotRun('pnpm-lock.yaml holds a top-level shape the lockfile reader does not know');
  return node;
}

export function splitDocuments(text: string): string[] {
  const documents: string[] = [];
  let current: string[] = [];
  for (const line of text.split('\n')) {
    if (line.trimEnd() === '---') {
      if (current.some((entry) => entry.trim() !== '')) documents.push(current.join('\n'));
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.some((entry) => entry.trim() !== '')) documents.push(current.join('\n'));
  return documents;
}
