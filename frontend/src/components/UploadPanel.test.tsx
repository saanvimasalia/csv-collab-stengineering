import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type UploadHandle } from '../api/client';
import type { UploadProgressEvent, UploadResult } from '../api/types';
import { UploadPanel } from './UploadPanel';

const CSV_OK = 'postId,id,name,email,body\n1,1,n,a@b.co,b\n';

const result: UploadResult = {
  uploadId: 'u1',
  filename: 'data.csv',
  uploadedBy: 'Alice',
  totalRows: 3,
  inserted: 1,
  unchanged: 0,
  conflicts: 1,
  alreadyPending: 0,
  invalid: 1,
  createdAt: '',
  errors: [{ line: 3, id: '2', messages: ['email is not a valid address'] }],
  errorsTruncated: false,
  warnings: [],
};

/** Minimal stand-in for the Socket.IO client: lets the test emit server events. */
function fakeSocket() {
  const handlers: Record<string, (p: UploadProgressEvent) => void> = {};
  return {
    id: 'sock-1',
    on: (e: string, h: (p: UploadProgressEvent) => void) => {
      handlers[e] = h;
    },
    off: () => undefined,
    emit: (e: string, p: UploadProgressEvent) => handlers[e]?.(p),
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const file = (content: string, name = 'data.csv') => new File([content], name, { type: 'text/csv' });

describe('<UploadPanel>', () => {
  it('rejects a non-CSV file without uploading', async () => {
    const uploadFn = vi.fn();
    render(<UploadPanel uploadFn={uploadFn} />);
    await userEvent.upload(screen.getByLabelText('CSV file'), file('hello', 'notes.txt'), { applyAccept: false });
    expect(await screen.findByRole('alert')).toHaveTextContent('Only .csv files are accepted.');
    expect(uploadFn).not.toHaveBeenCalled();
  });

  it('rejects a CSV with the wrong header without uploading', async () => {
    const uploadFn = vi.fn();
    render(<UploadPanel uploadFn={uploadFn} />);
    await userEvent.upload(screen.getByLabelText('CSV file'), file('a,b,c\n1,2,3\n'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Missing required column(s)');
    expect(uploadFn).not.toHaveBeenCalled();
  });

  it('shows upload progress, then server progress, then the summary', async () => {
    const socket = fakeSocket();
    const d = deferred<UploadResult>();
    let opts: Parameters<NonNullable<Parameters<typeof UploadPanel>[0]['uploadFn']>>[1] | undefined;
    const uploadFn = vi.fn((_f: File, o: typeof opts): UploadHandle => {
      opts = o;
      return { promise: d.promise, abort: vi.fn() };
    });
    const onComplete = vi.fn();
    render(<UploadPanel socket={socket} uploadFn={uploadFn} onComplete={onComplete} />);

    await userEvent.upload(screen.getByLabelText('CSV file'), file(CSV_OK));
    expect(uploadFn).toHaveBeenCalledOnce();
    expect(opts!.socketId).toBe('sock-1');

    act(() => opts!.onUploadProgress!(0.5));
    expect(screen.getByText('Uploading… 50%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');

    // Progress for someone else's upload token is ignored.
    act(() => socket.emit('upload:progress', { uploadToken: 'other', phase: 'saving', processed: 9, total: 9 }));
    expect(screen.getByText('Uploading… 50%')).toBeInTheDocument();

    act(() => socket.emit('upload:progress', { uploadToken: opts!.uploadToken, phase: 'saving', processed: 100, total: 200 }));
    expect(screen.getByText('Saving rows 100 / 200')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75');

    await act(async () => d.resolve(result));
    expect(screen.getByText('1 new')).toBeInTheDocument();
    expect(screen.getByText('1 conflict to review')).toBeInTheDocument();
    expect(screen.getByText('1 invalid')).toBeInTheDocument();
    expect(screen.getByText(/Line 3 \(id 2\): email is not a valid address/)).toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledWith(result);
  });

  it('shows server-side rejection details', async () => {
    const uploadFn = vi.fn(
      (): UploadHandle => ({
        promise: Promise.reject(
          new ApiError(422, 'NO_VALID_ROWS', 'None of the rows in the file are valid.', {
            errors: [{ line: 2, id: '1', messages: ['postId must be a positive whole number'] }],
          }),
        ),
        abort: vi.fn(),
      }),
    );
    render(<UploadPanel uploadFn={uploadFn} />);
    await userEvent.upload(screen.getByLabelText('CSV file'), file(CSV_OK));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('data.csv was not imported.');
    expect(alert).toHaveTextContent('Line 2 (id 1): postId must be a positive whole number');
  });

  it('lets the user cancel an upload in progress', async () => {
    const d = deferred<UploadResult>();
    const abort = vi.fn(() => d.reject(new ApiError(0, 'ABORTED', 'Upload cancelled.')));
    render(<UploadPanel uploadFn={() => ({ promise: d.promise, abort })} />);
    await userEvent.upload(screen.getByLabelText('CSV file'), file(CSV_OK));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(abort).toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Upload cancelled.');
  });
});
