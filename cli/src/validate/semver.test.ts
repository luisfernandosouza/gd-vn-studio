import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isValidRange, satisfies } from './semver.js';

const table = JSON.parse(readFileSync(resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..', 'docs/specs/conformance/semver/cases.json'), 'utf8')) as {
  versions: string[];
  cases: { range: string; valid: boolean; matches: string[] }[];
};

describe('faixas SemVer (conformance/semver/cases.json)', () => {
  it.each(table.cases)('"$range"', ({ range, valid, matches }) => {
    expect(isValidRange(range)).toBe(valid);
    expect(table.versions.filter((v) => satisfies(v, range))).toEqual(matches);
  });
});
