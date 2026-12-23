import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * `--color-border-secondary` is pure white in the dark theme. It is an alpha carrier, and
 * every use of it has to say how much: `border-[rgb(var(--color-border-secondary))]/20`.
 * Written bare it drew solid white boxes on the dark theme, 99 of them across 31 files, and
 * it looked right in the light theme, so nobody saw it there. `border-edge`, `divide-edge`
 * and `bg-edge` carry their own alpha and are the ones to reach for (DesignSpec §2).
 */

const walk = (path: string): string[] => {
  if (!statSync(path).isDirectory()) return /\.tsx?$/.test(path) ? [path] : [];
  return readdirSync(path)
    .filter((entry) => entry !== 'node_modules' && !entry.startsWith('.'))
    .flatMap((entry) => walk(join(path, entry)));
};

const SOURCES = ['App.tsx', 'components', 'utils', 'hooks'].filter(existsSync).flatMap(walk);

const BARE =
  /(?<![\w-])(?:border(?:-[trblxy])?|divide|bg|ring|outline)-(?:\[rgb\(var\(--color-border-secondary\)\)\]|secondary(?![\w-]))(?!\/)/g;

describe('the border token carries an alpha', () => {
  it('is never written bare', () => {
    const offenders = SOURCES.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (line.match(BARE) ?? []).map((hit) => `${file}:${i + 1}: ${hit}`))
    );
    expect(offenders, `use border-edge / divide-edge / bg-edge:\n${offenders.join('\n')}`).toEqual(
      []
    );
  });

  it('is defined for both themes', () => {
    const css = readFileSync('index.css', 'utf8');
    expect(css.match(/--color-edge:/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
