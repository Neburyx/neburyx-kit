export interface ProbeFinding {
  readonly folder: string;
  readonly rule: string;
}

/** Every package folder has a probe, and each probe imports every entry its package's manifest exports. */
export function probeFindings(packages: Readonly<Record<string, readonly string[]>>, probes: Readonly<Record<string, string>>): ProbeFinding[] {
  const found: ProbeFinding[] = [];
  for (const [folder, subpaths] of Object.entries(packages)) {
    const text = probes[folder];
    if (text === undefined) {
      found.push({ folder, rule: 'has no probe' });
      continue;
    }
    for (const subpath of subpaths) {
      const specifier = subpath === '.' ? `@neburyx-kit/${folder}` : `@neburyx-kit/${folder}/${subpath.replace(/^\.\//, '')}`;
      if (!text.includes(`'${specifier}'`) && !text.includes(`"${specifier}"`)) found.push({ folder, rule: `does not import ${specifier}` });
    }
    if (/catch\s*\(/.test(text)) found.push({ folder, rule: 'a catch block binds the error, which may hold a value' });
  }
  return found;
}
