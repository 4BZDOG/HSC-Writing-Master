import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { TreeColumnHeader } from '../../components/admin/contentAudit/AuditTreeRow';

/**
 * The readouts on each tree row are bare figures, so the labels pinned above
 * the tree are what say what they measure. Pin the words so a later layout pass
 * cannot quietly drop one.
 */
describe('audit tree column labels', () => {
  it('names every readout column above the tree', () => {
    render(<TreeColumnHeader />);
    for (const label of ['Syllabus', 'Gaps', 'Coverage', 'Questions', 'Samples']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });
});
