import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Editor from '../../components/Editor';

/** The page's "writing now" signal, which holds the background still (utils/writingSignal.ts). */

afterEach(cleanup);

const writing = () => document.body.classList.contains('is-writing');

describe('the writing signal', () => {
  it('is on while the response has focus, and the response still saves on the way out', () => {
    const onSave = vi.fn();
    render(<Editor value="" onChange={vi.fn()} onSave={onSave} />);
    const response = screen.getByLabelText('Your response');
    expect(writing()).toBe(false);
    fireEvent.focus(response);
    expect(writing()).toBe(true);
    fireEvent.blur(response);
    expect(writing()).toBe(false);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('goes off with the editor, focused or not', () => {
    const { unmount } = render(<Editor value="" onChange={vi.fn()} />);
    fireEvent.focus(screen.getByLabelText('Your response'));
    unmount();
    expect(writing()).toBe(false);
  });
});
