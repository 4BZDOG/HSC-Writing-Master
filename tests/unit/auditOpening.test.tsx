import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ContentAuditModal from '../../components/admin/ContentAuditModal';
import * as model from '../../components/admin/contentAudit/auditModel';
import type { Course } from '../../types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('audit opening', () => {
  const props = (courses: Course[]) => ({
    isOpen: true,
    courses,
    onClose: vi.fn(),
    updateCourses: vi.fn(),
    showToast: vi.fn(),
  });
  it('keeps a failed check dismissible and retries the library on the next open', async () => {
    const config = props([]);
    const check = vi.spyOn(model, 'countFilterMatches');
    vi.spyOn(model, 'buildAuditTree').mockReturnValueOnce(
      Array.from({ length: 2001 }, () => ({}) as model.TreeNode)
    );
    check.mockImplementationOnce(() => {
      throw new Error('test filter error');
    });
    const view = render(<ContentAuditModal {...config} />);
    expect((await screen.findByRole('alert')).textContent).toContain('library check failed');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(config.onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<ContentAuditModal {...config} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(check.mock.calls.length).toBeGreaterThan(1);
  });
  it('never mounts the studio or checks the next batch after cancellation', async () => {
    const config = props([]);
    const check = vi.spyOn(model, 'countFilterMatches');
    vi.spyOn(model, 'buildAuditTree').mockReturnValueOnce(
      Array.from({ length: 2001 }, () => ({}) as model.TreeNode)
    );
    const view = render(<ContentAuditModal {...config} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    view.rerender(<ContentAuditModal {...config} isOpen={false} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(check).not.toHaveBeenCalled();
  });
});
