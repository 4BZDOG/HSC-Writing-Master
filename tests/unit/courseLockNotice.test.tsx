import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import CourseLockNotice from '../../components/CourseLockNotice';

/**
 * The strip above the editor in a locked course (components/CourseLockNotice.tsx).
 * It tells the student before they write that marking needs an unlock, and what stays free.
 */

afterEach(cleanup);

describe('CourseLockNotice', () => {
  it('names the course, says writing stays free, and shows the price', () => {
    const onUnlock = vi.fn();
    render(<CourseLockNotice courseName="Chemistry" priceText="A$4.99" onUnlock={onUnlock} />);
    const note = screen.getByTestId('course-lock-notice');
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toContain('Marking in Chemistry needs a one-off unlock');
    expect(note.textContent).toContain('write and save your answer');
    fireEvent.click(screen.getByRole('button', { name: 'Unlock for A$4.99' }));
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('shows a plain Unlock button when no price has arrived', () => {
    render(<CourseLockNotice courseName="Physics" onUnlock={() => {}} />);
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeTruthy();
  });
});
