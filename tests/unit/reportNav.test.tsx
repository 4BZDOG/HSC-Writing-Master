import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import ReportNav from '../../components/feedback/ReportNav';

/**
 * The report's section links. Layout is measured in a browser (the report-column spec);
 * here the geometry is stubbed, so what is pinned is the rule: which section the bar
 * names as the one being read, and that the bar is solid rather than see-through.
 */

const ITEMS = [
  { id: 'report-next-mark', label: 'Next mark' },
  { id: 'report-commentary', label: 'Commentary' },
  { id: 'report-criteria', label: 'Criteria' },
];

const rect = (top: number) =>
  ({
    top,
    bottom: top + 40,
    left: 0,
    right: 0,
    width: 0,
    height: 40,
    x: 0,
    y: top,
    toJSON() {},
  }) as DOMRect;

const renderInScroller = () =>
  render(
    <div data-testid="desk" style={{ overflowY: 'auto' }}>
      <ReportNav items={ITEMS} />
      <section id="report-next-mark">next</section>
      <section id="report-commentary">commentary</section>
      <section id="report-criteria">criteria</section>
    </div>
  );

afterEach(() => vi.restoreAllMocks());

describe('the report section bar', () => {
  it('is a solid bar, not a translucent one that content shows through', () => {
    renderInScroller();
    const nav = screen.getByRole('navigation', { name: 'Report sections' });
    expect(nav.className).toContain('bg-surface');
    expect(nav.className).not.toMatch(/\/90|backdrop-blur/);
    // It runs to the edges of the desk, so nothing scrolls past its sides.
    expect(nav.className).toContain('-mx-6');
  });

  it('marks the link to the section that was clicked', () => {
    renderInScroller();
    const link = screen.getByRole('link', { name: 'Criteria' });
    const scrollIntoView = vi.fn();
    document.getElementById('report-criteria')!.scrollIntoView = scrollIntoView;
    fireEvent.click(link);
    expect(link.getAttribute('aria-current')).toBe('true');
    expect(scrollIntoView).toHaveBeenCalled();
    const others = within(screen.getByRole('navigation'))
      .getAllByRole('link')
      .filter((a) => a !== link);
    for (const other of others) expect(other.getAttribute('aria-current')).toBeNull();
  });

  it('names the section that has reached the reading line as the scroll moves', () => {
    const { getByTestId } = renderInScroller();
    const desk = getByTestId('desk');
    // The desk's top is at 0 and the reading line 120px below it. The commentary has
    // cleared that line; the criteria are still below it.
    Object.defineProperty(desk, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(desk, 'clientHeight', { value: 800, configurable: true });
    desk.scrollTop = 0;
    vi.spyOn(desk, 'getBoundingClientRect').mockReturnValue(rect(0));
    vi.spyOn(document.getElementById('report-next-mark')!, 'getBoundingClientRect').mockReturnValue(
      rect(-400)
    );
    vi.spyOn(
      document.getElementById('report-commentary')!,
      'getBoundingClientRect'
    ).mockReturnValue(rect(60));
    vi.spyOn(document.getElementById('report-criteria')!, 'getBoundingClientRect').mockReturnValue(
      rect(500)
    );

    act(() => {
      desk.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByRole('link', { name: 'Commentary' }).getAttribute('aria-current')).toBe(
      'true'
    );
    expect(screen.getByRole('link', { name: 'Criteria' }).getAttribute('aria-current')).toBeNull();
  });
});
