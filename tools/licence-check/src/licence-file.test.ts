import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.ts';
import { createFakeRepo, REAL_LICENSE, removeFakeRepos, type FakePackage } from './test-support.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(removeFakeRepos);

const alpha: FakePackage = { name: 'alpha', version: '1.0.0' };

describe('the licence file', () => {
  it.each([
    ['a file edited by one byte', REAL_LICENSE.replace('Apache License', 'Apache Licence')],
    ['a trailing space added', `${REAL_LICENSE} `],
    ['a different licence text', 'MIT License\n\nPermission is hereby granted, free of charge.\n'],
    ['an empty file', ''],
  ])('exits 1 naming LICENSE for %s', (_name, content) => {
    const result = runCli(createFakeRepo({ packages: [alpha], licenseFile: content }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('LICENSE: is not the unmodified Apache License, Version 2.0');
  });

  it('exits 1 naming LICENSE when the file is missing', () => {
    const result = runCli(createFakeRepo({ packages: [alpha], licenseFile: null }));
    expect(result.code).toBe(1);
    expect(result.err).toContain('LICENSE: is missing');
  });

  it('exits 2 when the licence file cannot be read', () => {
    const root = createFakeRepo({ packages: [alpha] });
    rmSync(join(root, 'LICENSE'));
    mkdirSync(join(root, 'LICENSE'));
    expect(runCli(root).code).toBe(2);
  });

  it('reports no violation for the repo licence file, whose digest is the recorded one', () => {
    expect(runCli(createFakeRepo({ packages: [alpha] })).code).toBe(0);
  });
});
