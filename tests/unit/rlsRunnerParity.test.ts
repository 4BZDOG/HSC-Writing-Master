import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The database tests run from two lists: .github/workflows/build.yml in CI, and
 * scripts/testRls.mjs on a developer's machine. A file missing from either one is a
 * check that quietly stops running there, which had happened to three of them.
 */
const root = resolve(__dirname, '../..');
const listed = (file: string): string[] =>
  [...readFileSync(resolve(root, file), 'utf8').matchAll(/supabase\/tests\/(\w+_tests\.sql)/g)]
    .map((match) => match[1])
    .filter((name, i, all) => all.indexOf(name) === i)
    .sort();

describe('the database test lists', () => {
  const onDisk = readdirSync(resolve(root, 'supabase/tests'))
    .filter((name) => name.endsWith('_tests.sql'))
    .sort();

  it('CI runs every file', () => {
    expect(listed('.github/workflows/build.yml')).toEqual(onDisk);
  });

  it('npm run test:rls runs every file', () => {
    expect(listed('scripts/testRls.mjs')).toEqual(onDisk);
  });
});
