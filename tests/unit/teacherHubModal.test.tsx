import React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Course, User } from '../../types';
import TeacherHubModal, { hubOwnerId } from '../../components/teacher/TeacherHubModal';
import { resetClassRecordsForTests } from '../../services/classRecordStore';

const loadCourse = (file: string): Course => {
  const parsed = JSON.parse(
    readFileSync(resolve(__dirname, '../../public/courseData', file), 'utf8')
  );
  return (Array.isArray(parsed) ? parsed[0] : parsed) as Course;
};
const software = loadCourse('HSCSoftwareEngineering09122025.json');

const teacher = { username: 'teacher', displayName: 'Teacher', role: 'teacher' } as User;

const renderHub = () => {
  const showToast = vi.fn();
  const onClose = vi.fn();
  render(
    <TeacherHubModal
      isOpen
      onClose={onClose}
      user={teacher}
      courses={[software]}
      showToast={showToast}
    />
  );
  return { showToast, onClose };
};

beforeEach(() => resetClassRecordsForTests());
afterEach(cleanup);

describe('TeacherHubModal', () => {
  it('keys records to the account, or the local name offline', () => {
    expect(hubOwnerId(teacher)).toBe('local:teacher');
    expect(hubOwnerId({ ...teacher, accountId: 'acc-1' } as User)).toBe('acc-1');
  });

  it('explains the hand-in steps when there are no classes, and creates one', async () => {
    renderHub();
    expect(await screen.findByText('How the Teacher hub works')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Class name'), { target: { value: '12 SE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create class' }));
    expect(await screen.findByRole('tab', { name: 'Overview' })).toBeTruthy();
    expect(screen.getByText('Students who may need help')).toBeTruthy();
  });

  it('loads the demo class and opens a flagged student', async () => {
    renderHub();
    fireEvent.click(await screen.findByRole('button', { name: /demo class first/ }));
    expect(await screen.findByText(/This is a demo class/)).toBeTruthy();
    expect(screen.getByText('Common weaknesses')).toBeTruthy();
    expect(screen.getByText('Syllabus coverage')).toBeTruthy();

    const help = screen.getByRole('region', { name: 'Students who may need help' });
    const first = within(help).getAllByRole('button')[0];
    fireEvent.click(first);
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Students' }).getAttribute('aria-selected')).toBe(
        'true'
      )
    );
    expect(screen.getByRole('button', { name: 'Remove from class' })).toBeTruthy();
  });

  it('moderates an answer from the Moderation tab', async () => {
    const { showToast } = renderHub();
    fireEvent.click(await screen.findByRole('button', { name: /demo class first/ }));
    await screen.findByText(/This is a demo class/);
    fireEvent.click(screen.getByRole('tab', { name: 'Moderation' }));
    const queue = screen.getByRole('region', { name: 'Check these next' });
    fireEvent.click((await within(queue).findAllByRole('button', { name: 'Moderate this mark' }))[0]);
    const input = within(queue).getByLabelText(/Your mark \(out of \d+\)/);
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(within(queue).getByRole('button', { name: 'Save mark' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Your mark is saved.', 'success'));
    const moderated = await screen.findByRole('region', { name: 'Moderated' });
    expect(within(moderated).getByText(/Your mark: 0\//)).toBeTruthy();
  });

  it('shows the demo assignments, a revision plan and the reports', async () => {
    renderHub();
    fireEvent.click(await screen.findByRole('button', { name: /demo class first/ }));
    await screen.findByText(/This is a demo class/);

    fireEvent.click(screen.getByRole('tab', { name: 'Assignments' }));
    const overdue = screen.getByRole('region', { name: 'Revision set 1' });
    expect(within(overdue).getByText(/^Was due /)).toBeTruthy();
    fireEvent.click(within(overdue).getByRole('button', { name: 'Show students' }));
    fireEvent.click(within(overdue).getAllByRole('button')[3]);
    expect(await screen.findByRole('region', { name: 'Revision plan' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Reports' }));
    expect(screen.getByRole('button', { name: 'Open the class report' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Every marked answer' })).toBeTruthy();
  });

  it('sets a new assignment', async () => {
    const { showToast } = renderHub();
    fireEvent.change(await screen.findByLabelText('Class name'), { target: { value: '12 SE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create class' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Assignments' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set an assignment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set assignment' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Give the assignment a name/);
    fireEvent.change(screen.getByLabelText('Assignment name'), { target: { value: 'Week 6' } });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Set assignment' }));
    expect(await screen.findByRole('region', { name: 'Week 6' })).toBeTruthy();
    expect(showToast).toHaveBeenCalledWith('Set Week 6.', 'success');
  });
});
