import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import BandSpinner, { BAND_SPINNER_PX } from '../../components/BandSpinner';
import { BAND_HEX } from '../../utils/renderUtils';

/**
 * The one inline spinner (components/BandSpinner.tsx). These pin what a wait
 * looks like and who may draw one: a wait is six band-coloured dots in band
 * order, on one scale, and a new spinning icon is a regression, not a choice.
 */

const dotsOf = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('.band-spinner-dot'));

describe('BandSpinner', () => {
  it('draws six dots, one per band, in band order', () => {
    const { container } = render(<BandSpinner />);
    const colours = dotsOf(container).map((d) => d.style.backgroundColor);
    // jsdom reports colours as rgb(); compare against the palette through the same parser.
    const probe = document.createElement('span');
    const expected = [1, 2, 3, 4, 5, 6].map((band) => {
      probe.style.backgroundColor = BAND_HEX[band];
      return probe.style.backgroundColor;
    });
    expect(colours).toEqual(expected);
  });

  it('keeps the four sizes on one scale', () => {
    expect(Object.values(BAND_SPINNER_PX)).toEqual([12, 16, 24, 32]);
    const { container } = render(<BandSpinner size="lg" />);
    const root = container.querySelector<HTMLElement>('.band-spinner')!;
    expect(root.style.width).toBe('32px');
    expect(root.style.height).toBe('32px');
  });

  it('is hidden from assistive technology unless it stands alone with a label', () => {
    const { container, unmount } = render(<BandSpinner />);
    expect(container.querySelector('.band-spinner')!.getAttribute('aria-hidden')).toBe('true');
    unmount();

    render(<BandSpinner label="Saving your draft" />);
    const status = screen.getByRole('status', { name: 'Saving your draft' });
    expect(status.getAttribute('aria-hidden')).toBeNull();
  });

  it('paints every dot in the text colour inside a solid button', () => {
    const { container } = render(<BandSpinner tone="current" />);
    dotsOf(container).forEach((d) => expect(d.style.backgroundColor).toBe('currentcolor'));
  });
});

const walk = (path: string): string[] => {
  if (!statSync(path).isDirectory()) return /\.tsx?$/.test(path) ? [path] : [];
  return readdirSync(path)
    .filter((entry) => entry !== 'node_modules' && !entry.startsWith('.'))
    .flatMap((entry) => walk(join(path, entry)));
};

const SOURCES = ['App.tsx', 'components'].filter(existsSync).flatMap(walk);

describe('every inline wait uses the shared spinner', () => {
  it('no source spins an icon with animate-spin, outside the spinner itself', () => {
    const offenders = SOURCES.filter(
      (file) =>
        !file.endsWith('components/BandSpinner.tsx') &&
        /animate-spin\b/.test(readFileSync(file, 'utf8'))
    );
    expect(offenders).toEqual([]);
  });
});
