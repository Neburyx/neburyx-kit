import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContainedHost } from './contained-host.ts';

afterEach(() => vi.restoreAllMocks());

function repoAndOutside(): { root: string; outside: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'kit-contained-')));
  const root = join(base, 'repo');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.ts'), 'export const secret = 1;');
  writeFileSync(join(root, 'inside.ts'), 'export const inside = 1;');
  return { root, outside };
}

describe('the contained compiler host', () => {
  it('never asks the filesystem to read, list or probe a path outside the repo, and records the attempt', () => {
    const { root, outside } = repoAndOutside();
    const read = vi.spyOn(ts.sys, 'readFile');
    const list = vi.spyOn(ts.sys, 'readDirectory');
    const exists = vi.spyOn(ts.sys, 'fileExists');
    const dirs = vi.spyOn(ts.sys, 'directoryExists');
    const subdirs = vi.spyOn(ts.sys, 'getDirectories');
    const contained = createContainedHost(root);
    const compiler = contained.createCompilerHost({});
    const target = join(outside, 'secret.ts');

    expect(contained.parseHost.readFile(target)).toBeUndefined();
    expect(contained.parseHost.readDirectory(outside, ['.ts'], [], ['**/*'])).toEqual([]);
    expect(contained.parseHost.fileExists(target)).toBe(false);
    expect(compiler.readFile(target)).toBeUndefined();
    expect(compiler.fileExists(target)).toBe(false);
    expect(compiler.directoryExists?.(outside)).toBe(false);
    expect(compiler.getDirectories?.(outside)).toEqual([]);
    expect(compiler.getSourceFile(target, ts.ScriptTarget.ES2022)).toBeUndefined();

    for (const spy of [read, list, exists, dirs, subdirs]) expect(spy).not.toHaveBeenCalled();
    expect(contained.blocked).toContain(target);
  });

  it('still reads a file inside the repo', () => {
    const { root } = repoAndOutside();
    const read = vi.spyOn(ts.sys, 'readFile');
    const contained = createContainedHost(root);
    expect(contained.parseHost.readFile(join(root, 'inside.ts'))).toContain('inside');
    expect(read).toHaveBeenCalledTimes(1);
    expect(contained.blocked).toEqual([]);
  });

  it('never reads a tsconfig that the build configuration extends outside the repo', () => {
    const { root, outside } = repoAndOutside();
    writeFileSync(join(outside, 'base.json'), JSON.stringify({ include: ['secret.ts'] }));
    writeFileSync(join(root, 'tsconfig.build.json'), JSON.stringify({ extends: join(outside, 'base.json') }));
    const read = vi.spyOn(ts.sys, 'readFile');
    const contained = createContainedHost(root);
    ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.build.json'), {}, {
      ...contained.parseHost,
      getCurrentDirectory: () => root,
      onUnRecoverableConfigFileDiagnostic: () => undefined,
    });
    expect(read.mock.calls.map(([path]) => path)).not.toContain(join(outside, 'base.json'));
    expect(contained.blocked).toContain(join(outside, 'base.json'));
  });

  it('does not list a linked directory that leads outside the repo during discovery that starts inside it', () => {
    const { root, outside } = repoAndOutside();
    symlinkSync(outside, join(root, 'linked'));
    const contained = createContainedHost(root);
    const found = contained.parseHost.readDirectory(root, ['.ts'], [], ['**/*']);
    expect(found.map((file) => file.split('/').pop())).toEqual(['inside.ts']);
    expect(contained.blocked.some((path) => path.endsWith('/linked'))).toBe(true);
  });

  it('does not list a directory that an include pattern points to outside the repo', () => {
    const { root, outside } = repoAndOutside();
    const contained = createContainedHost(root);
    const found = contained.parseHost.readDirectory(root, ['.ts'], [], ['../outside/**/*']);
    expect(found).toEqual([]);
    expect(contained.blocked).toContain(outside);
  });

  it('records a denied local target but stays silent for routine dependency lookups', () => {
    const { root, outside } = repoAndOutside();
    const compiler = createContainedHost(root).createCompilerHost({});
    const contained = createContainedHost(root);
    const host = contained.createCompilerHost({});
    expect(compiler.fileExists(join(outside, '..', 'node_modules', 'x', 'package.json'))).toBe(false);
    expect(host.fileExists(join(outside, '..', 'node_modules', 'x', 'package.json'))).toBe(false);
    expect(host.directoryExists?.(join(outside, '..', 'node_modules'))).toBe(false);
    expect(contained.blocked).toEqual([]);
    expect(host.fileExists(join(outside, 'secret.ts'))).toBe(false);
    expect(contained.blocked).toEqual([join(outside, 'secret.ts')]);
  });

  it('records a denied read or listing under node_modules, and is silent only for ancestor existence probes', () => {
    const { root, outside } = repoAndOutside();
    const contained = createContainedHost(root);
    const ancestorProbe = join(outside, '..', 'node_modules', 'pkg', 'package.json');
    expect(contained.parseHost.fileExists(ancestorProbe)).toBe(false);
    expect(contained.blocked).toEqual([]);
    const target = join(outside, 'node_modules', 'pkg', 'index.ts');
    expect(contained.parseHost.fileExists(target)).toBe(false);
    expect(contained.blocked).toEqual([target]);
    expect(contained.parseHost.readFile(ancestorProbe)).toBeUndefined();
    expect(contained.parseHost.readDirectory(join(outside, 'node_modules'), ['.ts'], [], ['**/*'])).toEqual([]);
    expect(contained.blocked).toContain(ancestorProbe);
    expect(contained.blocked).toContain(join(outside, 'node_modules'));
  });
});
