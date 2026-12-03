import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ConflictEntry } from '../state/conflicts';
import { ConflictCard } from './ConflictCard';
import { ConflictPanel } from './ConflictPanel';

const base: ConflictEntry = {
  id: 7,
  uploadId: 'u1',
  filename: 'data_tab_b.csv',
  recordId: 1,
  existing: { id: 1, postId: 1, name: 'same', email: 'Eliseo@gardner.biz', body: 'old body text' },
  incoming: { id: 1, postId: 1, name: 'same', email: 'eliseo@gardner-corp.biz', body: 'new body text' },
  baseVersion: 3,
  changedFields: ['email', 'body'],
  status: 'pending',
  resolution: null,
  createdBy: 'Bob',
  createdAt: new Date().toISOString(),
  resolvedBy: null,
  resolvedAt: null,
};

describe('<ConflictCard>', () => {
  it('shows only the changed fields, old vs new, with the base version', () => {
    render(<ConflictCard conflict={base} busy={false} now={Date.now()} onResolve={vi.fn()} />);
    expect(screen.getByText('Record #1')).toBeInTheDocument();
    expect(screen.getByText(/\(v3\)/)).toBeInTheDocument();
    expect(screen.getByTestId('old-email')).toHaveTextContent('Eliseo@gardner.biz');
    expect(screen.getByTestId('new-email')).toHaveTextContent('eliseo@gardner-corp.biz');
    expect(screen.queryByTestId('old-name')).not.toBeInTheDocument();
    expect(screen.getByText('Unchanged: Post ID, Name')).toBeInTheDocument();
  });

  it('highlights only the words that changed', () => {
    render(<ConflictCard conflict={base} busy={false} now={Date.now()} onResolve={vi.fn()} />);
    const oldBody = screen.getByTestId('old-body');
    const newBody = screen.getByTestId('new-body');
    expect(within(oldBody).getByText('old').tagName).toBe('DEL');
    expect(within(newBody).getByText('new').tagName).toBe('INS');
    expect(newBody.querySelectorAll('ins')).toHaveLength(1);
  });

  it('calls onResolve with the chosen side', async () => {
    const onResolve = vi.fn();
    render(<ConflictCard conflict={base} busy={false} now={Date.now()} onResolve={onResolve} />);
    await userEvent.click(screen.getByRole('button', { name: 'Keep current version of record 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Use uploaded version of record 1' }));
    expect(onResolve.mock.calls).toEqual([
      [7, 'existing'],
      [7, 'incoming'],
    ]);
  });

  it('disables the buttons while a request is in flight', () => {
    render(<ConflictCard conflict={base} busy now={Date.now()} onResolve={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Keep current/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Use uploaded/ })).toBeDisabled();
  });

  it('shows who resolved it and hides the buttons', () => {
    render(
      <ConflictCard
        conflict={{ ...base, status: 'resolved', resolution: 'use_incoming', resolvedBy: 'Alice' }}
        busy={false}
        now={Date.now()}
        onResolve={vi.fn()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Alice applied the uploaded version');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('<ConflictPanel>', () => {
  it('shows an empty state', () => {
    render(<ConflictPanel conflicts={[]} busyIds={new Set()} now={0} onResolve={vi.fn()} onResolveMany={vi.fn()} />);
    expect(screen.getByText(/No conflicts/)).toBeInTheDocument();
    expect(screen.getByLabelText('0 pending')).toBeInTheDocument();
  });

  it('groups by upload and offers bulk actions for pending ones only', async () => {
    const onResolveMany = vi.fn();
    const list: ConflictEntry[] = [
      base,
      { ...base, id: 8, recordId: 2 },
      { ...base, id: 9, recordId: 3, status: 'resolved', resolution: 'keep_existing', resolvedBy: 'Bob' },
    ];
    render(<ConflictPanel conflicts={list} busyIds={new Set()} now={0} onResolve={vi.fn()} onResolveMany={onResolveMany} />);
    expect(screen.getByLabelText('2 pending')).toBeInTheDocument();
    expect(screen.getByText('data_tab_b.csv')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use all uploaded' }));
    expect(onResolveMany).toHaveBeenCalledWith([7, 8], 'incoming');
  });
});
