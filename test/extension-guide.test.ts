import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { STARTER_TOOLS } from './support/starter-tools.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = join(repoRoot, 'docs', 'extending.md');
const SCOPE = '@neburyx-kit/';
const PRIVATE_ID = /\b(?:EP|FE|DC|DD|DR|DP|OD|B)-?\d/u;

export interface Block {
  /** The nearest heading above the block. */
  readonly heading: string;
  /** The position of the block among the blocks under that heading, from 1. */
  readonly index: number;
  readonly language: string;
  readonly code: string;
}

/** The fenced code blocks of a Markdown text, each with its heading and its place under it. */
export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  const counts = new Map<string, number>();
  let heading = '';
  let open: { language: string; lines: string[] } | undefined;
  for (const line of markdown.split('\n')) {
    if (open === undefined) {
      const fence = /^```(.*)$/u.exec(line);
      if (fence !== null) open = { language: (fence[1] ?? '').trim(), lines: [] };
      else {
        const title = /^#{1,6}\s+(.*)$/u.exec(line);
        if (title !== null) heading = title[1] ?? '';
      }
    } else if (line.startsWith('```')) {
      const index = (counts.get(heading) ?? 0) + 1;
      counts.set(heading, index);
      blocks.push({ heading, index, language: open.language, code: open.lines.join('\n') });
      open = undefined;
    } else open.lines.push(line);
  }
  return blocks;
}

/** The entries of every package: `@neburyx-kit/<folder>` and `@neburyx-kit/<folder>/testing`, as the source file each manifest names. */
function entryPaths(): Record<string, string[]> {
  const paths: Record<string, string[]> = {};
  const packages = join(repoRoot, 'packages');
  for (const folder of ['agent-kit', 'contracts', 'evals', 'graph-analysis', 'grounded-answers', 'llm-providers', 'llm-runtime', 'screening']) {
    const manifest = JSON.parse(readFileSync(join(packages, folder, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    for (const [entry, source] of Object.entries(manifest.exports)) paths[entry === '.' ? `${SCOPE}${folder}` : `${SCOPE}${folder}/${entry.slice(2)}`] = [join(packages, folder, source)];
  }
  return paths;
}

/** The repo's own compiler options (`tsconfig.base.json`), with the entries of the packages and the type roots added. */
function compilerOptions(): ts.CompilerOptions {
  const file = join(repoRoot, 'tsconfig.base.json');
  const config = ts.readConfigFile(file, ts.sys.readFile);
  if (config.error !== undefined) throw new Error(`${file}: ${ts.flattenDiagnosticMessageText(config.error.messageText, ' ')}`);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, repoRoot);
  if (parsed.errors.length > 0) throw new Error(`${file}: ${parsed.errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, ' ')).join('; ')}`);
  return { ...parsed.options, noEmit: true, typeRoots: [join(repoRoot, 'node_modules', '@types')], paths: entryPaths() };
}

const OPTIONS = compilerOptions();

const FENCE_LANGUAGES = ['ts', 'text', 'bash'];

const isModule = (source: ts.SourceFile): boolean => source.statements.some((statement) => ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isExportAssignment(statement) || (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true));

/** Whether a position is inside an import of one of the kit's entries; the import check above names those names itself. */
function insideEntryImport(source: ts.SourceFile, position: number): boolean {
  return source.statements.some((statement) => ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith(SCOPE) && position >= statement.getStart(source) && position < statement.getEnd());
}

/** What is wrong with the `ts` blocks of a guide (each is compiled as a file of `packages/agent-kit`, where `zod` resolves; a first line `// file: name.ts` gives the block that file name, so a later block can import it): a block that is not a whole module, an import of a name the entry does not export, and anything that does not compile. Each problem names the block by heading and index. */
export function guideProblems(markdown: string): string[] {
  const all = blocksOf(markdown);
  const blocks = all.filter((block) => block.language === 'ts');
  const files = new Map<string, Block>();
  const problems: string[] = all.filter((block) => !FENCE_LANGUAGES.includes(block.language)).map((block) => `"${block.heading}" block ${block.index}: the fence language "${block.language}" is not one of ${FENCE_LANGUAGES.join(', ')}`);
  blocks.forEach((block, position) => {
    const named = /^\/\/ file: ([\w.-]+\.ts)$/u.exec(block.code.split('\n')[0] ?? '');
    const name = join(repoRoot, 'packages', 'agent-kit', named?.[1] ?? `guide-block-${position + 1}.ts`);
    files.set(name, block);
  });
  const host = ts.createCompilerHost(OPTIONS);
  const original = { exists: host.fileExists.bind(host), read: host.readFile.bind(host), source: host.getSourceFile.bind(host) };
  host.fileExists = (path) => files.has(path) || original.exists(path);
  host.readFile = (path) => files.get(path)?.code ?? original.read(path);
  host.getSourceFile = (path, languageVersion, onError, shouldCreate) => {
    const block = files.get(path);
    return block === undefined ? original.source(path, languageVersion, onError, shouldCreate) : ts.createSourceFile(path, block.code, languageVersion, true);
  };
  const program = ts.createProgram([...files.keys()], OPTIONS, host);
  const checker = program.getTypeChecker();
  const label = (block: Block): string => `"${block.heading}" block ${block.index}`;
  for (const [name, block] of files) {
    const source = program.getSourceFile(name);
    if (source === undefined) continue;
    if (!isModule(source)) problems.push(`${label(block)}: not a whole module (mark a fragment as text)`);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith(SCOPE)) continue;
      const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
      const exported = new Set(symbol === undefined ? [] : checker.getExportsOfModule(symbol).map((each) => each.name));
      const bindings = statement.importClause?.namedBindings;
      if (symbol === undefined) problems.push(`${label(block)}: ${statement.moduleSpecifier.text} is not an entry`);
      else if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text;
          if (!exported.has(imported)) problems.push(`${label(block)}: ${imported} is not exported by ${statement.moduleSpecifier.text}`);
        }
      }
    }
    for (const diagnostic of ts.getPreEmitDiagnostics(program, source)) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
      if ((diagnostic.code === 2305 || diagnostic.code === 2724) && diagnostic.start !== undefined && insideEntryImport(source, diagnostic.start)) continue;
      problems.push(`${label(block)}: ${message}`);
    }
  }
  return problems;
}

/** The names in the first cell of the rows, in code font, of the table under a heading. */
export function tableNames(markdown: string, heading: string): string[] {
  const start = markdown.search(new RegExp(`^#+\\s+${heading}\\s*$`, 'mu'));
  if (start < 0) return [];
  const rest = markdown.slice(start).split('\n').slice(1);
  const end = rest.findIndex((line) => /^#+\s/u.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).flatMap((line) => {
    const row = /^\| `([^`]+)` \|/u.exec(line);
    return row === null ? [] : [row[1] ?? ''];
  });
}

export function starterTableProblems(markdown: string): string[] {
  const names = tableNames(markdown, 'Change a starter tool');
  return [...STARTER_TOOLS.filter((tool) => !names.includes(tool)).map((tool) => `the starter-tool table lacks ${tool}`), ...names.filter((name) => !(STARTER_TOOLS as readonly string[]).includes(name)).map((name) => `the starter-tool table holds ${name}, which is not a starter tool`)];
}

export const privateIdProblems = (markdown: string): string[] => (PRIVATE_ID.test(markdown) ? ['the guide holds a private-ID pattern'] : []);

const guide = existsSync(GUIDE) ? readFileSync(GUIDE, 'utf8') : '';
const MODULE = "import { judgeSentences } from '@neburyx-kit/grounded-answers';\nexport const run = judgeSentences;";

describe('the planted guides', () => {
  const wrap = (code: string, language = 'ts'): string => `## Heading\n\n\`\`\`${language}\n${code}\n\`\`\`\n`;

  it('names a block whose import is not exported', () => {
    expect(guideProblems(wrap("import { nothingLikeThis } from '@neburyx-kit/grounded-answers';\nexport const x = nothingLikeThis;"))).toEqual(['"Heading" block 1: nothingLikeThis is not exported by @neburyx-kit/grounded-answers']);
  });

  it('names a block that does not compile', () => {
    expect(guideProblems(wrap("export const x: number = 'text';"))).toEqual(['"Heading" block 1: Type \'string\' is not assignable to type \'number\'.']);
  });

  it('names a block that is not a whole module, and leaves a text block alone', () => {
    expect(guideProblems(wrap('const x = 1;'))).toEqual(['"Heading" block 1: not a whole module (mark a fragment as text)']);
    expect(guideProblems(wrap('const x: number = "a";', 'text'))).toEqual([]);
  });

  it('refuses an import of a name that another block or package does not export', () => {
    const two = '## Heading\n\n```ts\n// file: a.ts\nexport const x = 1;\n```\n\n```ts\nimport { y } from \'./a.ts\';\nexport const z = y;\n```\n';
    const problems = guideProblems(two);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^"Heading" block 2: Module .* has no exported member 'y'\.$/u);
  });

  it('refuses a fence language that is not checked', () => {
    expect(guideProblems(wrap('export const x = 1;', 'typescript'))).toEqual(['"Heading" block 1: the fence language "typescript" is not one of ts, text, bash']);
    expect(guideProblems(wrap('export const x = 1;', 'ts title=x'))).toEqual(['"Heading" block 1: the fence language "ts title=x" is not one of ts, text, bash']);
  });

  it('accepts a whole module that compiles', () => {
    expect(guideProblems(wrap(MODULE))).toEqual([]);
  });

  it('finds a private-ID pattern and a starter-tool table that lacks or adds a tool', () => {
    expect(privateIdProblems(`see ${['E', 'P'].join('')}-${25} for more`)).toHaveLength(1);
    expect(privateIdProblems('nothing here')).toEqual([]);
    const rows = (names: string[]): string => `### Change a starter tool\n\n| Tool | x |\n|---|---|\n${names.map((name) => `| \`${name}\` | y |`).join('\n')}\n`;
    expect(starterTableProblems(rows(STARTER_TOOLS.slice(1)))).toEqual([`the starter-tool table lacks ${STARTER_TOOLS[0]}`]);
    expect(starterTableProblems(rows([...STARTER_TOOLS, 'tenth']))).toEqual(['the starter-tool table holds tenth, which is not a starter tool']);
    expect(starterTableProblems(rows([...STARTER_TOOLS]))).toEqual([]);
  });
});

describe('the guide', () => {
  it('exists, links the versioning page and each package README, and holds no private ID', () => {
    expect(guide).not.toBe('');
    expect(guide).toContain('](versioning.md)');
    for (const folder of ['agent-kit', 'contracts', 'evals', 'graph-analysis', 'grounded-answers', 'llm-providers', 'llm-runtime', 'screening']) expect(guide).toContain(`](../packages/${folder}/README.md)`);
    expect(privateIdProblems(guide)).toEqual([]);
  });

  it('points to the MCP server example and that example exists', () => {
    expect(guide).toContain('](../examples/mcp-server/README.md)');
    expect(existsSync(join(repoRoot, 'examples', 'mcp-server', 'README.md'))).toBe(true);
  });

  it('names the five rules and gives each package a row in the suite table', () => {
    for (const phrase of ['**Values travel only as parameters.**', '**Every read is bounded.**', '**Every count carries a label.** A count is `exact`, `estimated`, `lowerBound` or `unknown`', '**Every answer is cited.**', '**A masked or unavailable value is never an oracle.**']) expect(guide).toContain(phrase);
    for (const folder of ['contracts', 'llm-runtime', 'llm-providers', 'grounded-answers', 'agent-kit', 'graph-analysis', 'evals', 'screening']) expect(guide).toContain(`pnpm vitest run packages/${folder}`);
  });

  it('names the nine starter tools, no more and no fewer', () => {
    expect(starterTableProblems(guide)).toEqual([]);
  });

  it('has code blocks that import only names that exist and compile together', () => {
    expect(guideProblems(guide)).toEqual([]);
  });

  it('is linked from the README and named, with its two tests, in CLAUDE.md', () => {
    expect(readFileSync(join(repoRoot, 'README.md'), 'utf8')).toContain('docs/extending.md');
    const claude = readFileSync(join(repoRoot, 'CLAUDE.md'), 'utf8');
    for (const name of ['docs/extending.md', 'test/export-documentation.test.ts', 'test/extension-guide.test.ts']) expect(claude).toContain(name);
  });
});
