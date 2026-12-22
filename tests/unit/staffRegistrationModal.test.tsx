import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '../../types';
import StaffRegistrationModal from '../../components/StaffRegistrationModal';
import type { StaffRegistrationRequest } from '../../services/staffRegistrationService';

const { fetchRequest, submitRequest } = vi.hoisted(() => ({
  fetchRequest: vi.fn(),
  submitRequest: vi.fn(),
}));

vi.mock('../../services/staffRegistrationService', () => ({
  fetchStaffRegistration: fetchRequest,
  requestStaffRegistration: submitRequest,
}));

const request: StaffRegistrationRequest = {
  user_id: 'account-1',
  kind: 'school',
  status: 'pending',
  contact_name: 'Pat Teacher',
  contact_email: 'pat@example.test',
  school_name: 'Example High School',
  locality: '2042',
  representative_role: 'Principal',
  school_intent: 'join',
  requested_at: '2026-12-01T00:00:00Z',
};

const user = {
  accountId: 'account-1',
  displayName: 'Pat Teacher',
  role: 'user',
} as User & { accountId: string };

const launch = (kind: 'teacher' | 'school') =>
  render(
    <StaffRegistrationModal
      user={user}
      kind={kind}
      onClose={vi.fn()}
      onOpenTeacherHub={vi.fn()}
      onRefreshAccess={vi.fn()}
      showToast={vi.fn()}
    />
  );

beforeEach(() => {
  fetchRequest.mockReset();
  submitRequest.mockReset();
});

describe('staff registration', () => {
  it('keeps the school details on failure and shows a pending request after retry', async () => {
    const input = userEvent.setup();
    fetchRequest.mockResolvedValue(null);
    submitRequest
      .mockRejectedValueOnce(new Error('Please try again.'))
      .mockResolvedValueOnce(request);
    launch('school');

    const submit = await screen.findByRole('button', { name: 'Request school setup' });
    await input.selectOptions(screen.getByLabelText('What would you like to do?'), 'join');
    await input.type(screen.getByLabelText('School name'), 'Example High School');
    await input.type(screen.getByLabelText('Suburb or postcode'), '2042');
    await input.type(screen.getByLabelText('Your role at the school'), 'Principal');
    await input.click(submit);

    expect((await screen.findByRole('alert')).textContent).toMatch('Please try again');
    expect((screen.getByLabelText('School name') as HTMLInputElement).value).toBe(
      'Example High School'
    );
    await input.click(submit);

    expect(await screen.findByText('School setup requested')).toBeTruthy();
    expect(submitRequest).toHaveBeenLastCalledWith('school', 'Pat Teacher', {
      name: 'Example High School',
      locality: '2042',
      role: 'Principal',
      intent: 'join',
    });
  });

  it('shows the existing teacher request instead of offering a duplicate submission', async () => {
    fetchRequest.mockResolvedValue({ ...request, kind: 'teacher' });
    launch('teacher');

    expect(await screen.findByText('Your teacher access request is under review')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request teacher access' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Teacher Hub' })).toBeNull();
    expect(fetchRequest).toHaveBeenCalledWith('account-1', 'teacher');
  });
});
