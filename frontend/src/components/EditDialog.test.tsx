import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../api/client';
import type { StoredRecord } from '../api/types';
import { EditDialog, validateDraft } from './EditDialog';

const record: StoredRecord = {
  id: 2,
  postId: 1,
  name: 'original',
  email: 'a@b.co',
  body: 'body',
  version: 1,
  updatedAt: '',
  updatedBy: 'Alice',
};

describe('validateDraft', () => {
  const ok = { postId: '1', name: 'n', email: 'a@b.co', body: 'b' };
  it('accepts valid input', () => expect(validateDraft(ok)).toEqual({}));
  it('flags each invalid field', () => {
    expect(validateDraft({ postId: '0', name: ' ', email: 'bad', body: '' })).toEqual({
      postId: expect.any(String),
      name: 'Required',
      email: 'Not a valid email address',
      body: 'Required',
    });
    expect(validateDraft({ ...ok, postId: '1.5' }).postId).toBeDefined();
  });
});

describe('<EditDialog>', () => {
  it('saves with the version it started from', async () => {
    const save = vi.fn().mockResolvedValue({ record: { ...record, name: 'renamed', version: 2 }, changed: true, affected: [] });
    const onSaved = vi.fn();
    render(<EditDialog record={record} onClose={vi.fn()} onSaved={onSaved} save={save} />);
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'renamed');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).toHaveBeenCalledWith(2, { version: 1, postId: 1, name: 'renamed', email: 'a@b.co', body: 'body' });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'renamed', version: 2 }));
  });

  it('does not submit invalid input', async () => {
    const save = vi.fn();
    render(<EditDialog record={record} onClose={vi.fn()} onSaved={vi.fn()} save={save} />);
    await userEvent.clear(screen.getByLabelText('Email'));
    await userEvent.type(screen.getByLabelText('Email'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Not a valid email address')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it('on a version conflict, shows their changes and lets the user choose', async () => {
    const theirs = { ...record, name: 'their name', version: 2, updatedBy: 'Bob' };
    const save = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'stale', { current: theirs }))
      .mockResolvedValueOnce({ record: { ...record, name: 'my name', version: 3 }, changed: true, affected: [] });
    const onSaved = vi.fn();
    render(<EditDialog record={record} onClose={vi.fn()} onSaved={onSaved} save={save} />);

    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'my name');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Bob saved a newer version (v2)');
    expect(alert).toHaveTextContent('their name');

    // Overwrite deliberately: retried against THEIR version, so it's an informed choice.
    await userEvent.click(screen.getByRole('button', { name: 'Save mine over theirs' }));
    expect(save).toHaveBeenLastCalledWith(2, expect.objectContaining({ version: 2, name: 'my name' }));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }));
  });

  it('can discard my changes in favour of theirs', async () => {
    const theirs = { ...record, name: 'their name', version: 2, updatedBy: 'Bob' };
    const save = vi.fn().mockRejectedValue(new ApiError(409, 'VERSION_CONFLICT', 'stale', { current: theirs }));
    const onSaved = vi.fn();
    render(<EditDialog record={record} onClose={vi.fn()} onSaved={onSaved} save={save} />);
    await userEvent.type(screen.getByLabelText('Name'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard mine, keep theirs' }));
    expect(onSaved).toHaveBeenCalledWith(theirs);
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<EditDialog record={record} onClose={onClose} onSaved={vi.fn()} save={vi.fn()} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
