import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StoredRecord } from '../api/types';
import { RecordsTable } from './RecordsTable';

const r = (id: number, extra: Partial<StoredRecord> = {}): StoredRecord => ({
  id,
  postId: 1,
  name: `name ${id}`,
  email: `u${id}@x.co`,
  body: 'first\\nsecond',
  version: 1,
  updatedAt: '',
  updatedBy: 'Alice',
  ...extra,
});

describe('<RecordsTable>', () => {
  it('renders one row per record and shows literal \\n as spaces', () => {
    render(<RecordsTable records={[r(1), r(2)]} loading={false} query="" highlightIds={new Set()} onEdit={vi.fn()} />);
    expect(screen.getAllByRole('row')).toHaveLength(3); // header + 2
    expect(screen.getAllByText('first second')).toHaveLength(2);
  });

  it('flags records with a pending conflict and highlights recently changed rows', () => {
    render(
      <RecordsTable records={[r(1, { hasPendingConflict: true }), r(2)]} loading={false} query="" highlightIds={new Set([2])} onEdit={vi.fn()} />,
    );
    expect(screen.getByText('conflict')).toBeInTheDocument();
    expect(screen.getByText('name 2').closest('tr')).toHaveClass('flash');
  });

  it('shows a helpful empty state for an empty dataset and for a search miss', () => {
    const { rerender } = render(<RecordsTable records={[]} loading={false} query="" highlightIds={new Set()} onEdit={vi.fn()} />);
    expect(screen.getByText(/No data yet/)).toBeInTheDocument();
    rerender(<RecordsTable records={[]} loading={false} query="zzz" highlightIds={new Set()} onEdit={vi.fn()} />);
    expect(screen.getByText('No records match "zzz".')).toBeInTheDocument();
  });

  it('keeps showing old rows (dimmed) while loading instead of flashing empty', () => {
    render(<RecordsTable records={[r(1)]} loading query="" highlightIds={new Set()} onEdit={vi.fn()} />);
    expect(screen.getByText('name 1')).toBeInTheDocument();
    expect(screen.getByRole('table').parentElement).toHaveAttribute('aria-busy', 'true');
  });

  it('opens the editor for a row', async () => {
    const onEdit = vi.fn();
    render(<RecordsTable records={[r(1)]} loading={false} query="" highlightIds={new Set()} onEdit={onEdit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit record 1' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });
});
