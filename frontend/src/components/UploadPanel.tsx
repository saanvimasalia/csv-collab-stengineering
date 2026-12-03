import { useEffect, useRef, useState, type DragEvent } from 'react';
import { ApiError, uploadFile as defaultUploadFile, type UploadHandle } from '../api/client';
import type { RowError, UploadProgressEvent, UploadResult } from '../api/types';
import { checkHeader, precheckFile } from '../lib/csvPrecheck';
import { plural } from '../lib/format';

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking'; filename: string }
  | { kind: 'uploading'; filename: string; fraction: number }
  | { kind: 'processing'; filename: string; processed: number; total: number }
  | { kind: 'done'; result: UploadResult }
  | { kind: 'error'; filename?: string; message: string; details: string[] };

/** The slice of the Socket.IO client this component needs (easy to fake in tests). */
export interface ProgressSource {
  id?: string;
  on(event: 'upload:progress', handler: (p: UploadProgressEvent) => void): unknown;
  off(event: 'upload:progress', handler: (p: UploadProgressEvent) => void): unknown;
}

interface Props {
  socket?: ProgressSource;
  uploadFn?: typeof defaultUploadFile;
  onComplete?: (result: UploadResult) => void;
}

function describeRowError(e: RowError): string {
  return `Line ${e.line}${e.id ? ` (id ${e.id})` : ''}: ${e.messages.join('; ')}`;
}

function errorDetails(err: unknown): string[] {
  if (!(err instanceof ApiError) || !err.details) return [];
  const d = err.details as { errors?: RowError[]; found?: string[] };
  if (d.errors) return d.errors.map(describeRowError);
  if (d.found) return [`Columns found: ${d.found.join(', ') || '(none)'}`];
  return [];
}

/** Overall progress: first half is sending bytes, second half is the server saving rows. */
function percentOf(phase: Phase): number {
  switch (phase.kind) {
    case 'uploading':
      return Math.round(phase.fraction * 50);
    case 'processing':
      return 50 + (phase.total ? Math.round((phase.processed / phase.total) * 50) : 0);
    case 'done':
      return 100;
    default:
      return 0;
  }
}

export function UploadPanel({ socket, uploadFn = defaultUploadFile, onComplete }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef('');
  const handleRef = useRef<UploadHandle | null>(null);

  // Server-side processing progress arrives over the socket, tagged with our upload token.
  useEffect(() => {
    if (!socket) return;
    const onProgress = (p: UploadProgressEvent) => {
      if (p.uploadToken !== tokenRef.current) return;
      setPhase((prev) =>
        prev.kind === 'uploading' || prev.kind === 'processing'
          ? { kind: 'processing', filename: prev.filename, processed: p.processed, total: p.total }
          : prev,
      );
    };
    socket.on('upload:progress', onProgress);
    return () => {
      socket.off('upload:progress', onProgress);
    };
  }, [socket]);

  const busy = phase.kind === 'checking' || phase.kind === 'uploading' || phase.kind === 'processing';

  async function handleFile(file: File) {
    const precheck = precheckFile(file);
    if (precheck) {
      setPhase({ kind: 'error', filename: file.name, message: precheck, details: [] });
      return;
    }
    setPhase({ kind: 'checking', filename: file.name });
    const headerProblem = await checkHeader(file);
    if (headerProblem) {
      setPhase({ kind: 'error', filename: file.name, message: headerProblem, details: [] });
      return;
    }

    tokenRef.current = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setPhase({ kind: 'uploading', filename: file.name, fraction: 0 });
    const handle = uploadFn(file, {
      socketId: socket?.id,
      uploadToken: tokenRef.current,
      onUploadProgress: (fraction) =>
        setPhase((prev) => (prev.kind === 'uploading' ? { ...prev, fraction } : prev)),
    });
    handleRef.current = handle;
    try {
      const result = await handle.promise;
      setPhase({ kind: 'done', result });
      onComplete?.(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed.';
      setPhase({ kind: 'error', filename: file.name, message, details: errorDetails(err) });
    } finally {
      handleRef.current = null;
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const files = e.dataTransfer.files;
    if (files.length > 1) {
      setPhase({ kind: 'error', message: 'Please drop one file at a time.', details: [] });
      return;
    }
    if (files[0]) void handleFile(files[0]);
  }

  const pct = percentOf(phase);

  return (
    <section className="card upload" aria-labelledby="upload-title">
      <div className="card-head">
        <h2 id="upload-title">Upload CSV</h2>
        <span className="muted small">Columns: postId, id, name, email, body · max 10 MB</span>
      </div>

      <div
        className={`dropzone${dragging ? ' dragging' : ''}${busy ? ' busy' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        data-testid="dropzone"
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="visually-hidden"
          id="file-input"
          aria-label="CSV file"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
          }}
        />
        {!busy && (
          <p>
            Drag a CSV here, or{' '}
            <button type="button" className="link-button" onClick={() => inputRef.current?.click()}>
              choose a file
            </button>
          </p>
        )}

        {busy && (
          <div className="progress-wrap" aria-live="polite">
            <div className="progress-label">
              <strong>{phase.filename}</strong>
              <span>
                {phase.kind === 'checking' && 'Checking file…'}
                {phase.kind === 'uploading' && `Uploading… ${Math.round(phase.fraction * 100)}%`}
                {phase.kind === 'processing' &&
                  (phase.total ? `Saving rows ${phase.processed} / ${phase.total}` : 'Validating rows…')}
              </span>
            </div>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            {phase.kind === 'uploading' && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleRef.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {phase.kind === 'done' && <UploadSummary result={phase.result} />}

      {phase.kind === 'error' && (
        <div className="alert alert-error" role="alert">
          <strong>{phase.filename ? `${phase.filename} was not imported. ` : ''}</strong>
          {phase.message}
          {phase.details.length > 0 && (
            <ul className="error-list">
              {phase.details.slice(0, 20).map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function UploadSummary({ result }: { result: UploadResult }) {
  return (
    <div className="summary" role="status">
      <div className="summary-title">
        <strong>{result.filename}</strong> processed: {plural(result.totalRows, 'row')}
      </div>
      <div className="chips">
        <span className="chip chip-green">{result.inserted} new</span>
        <span className="chip">{result.unchanged} unchanged</span>
        {result.conflicts > 0 && <span className="chip chip-amber">{plural(result.conflicts, 'conflict')} to review</span>}
        {result.alreadyPending > 0 && <span className="chip">{result.alreadyPending} already pending</span>}
        {result.invalid > 0 && <span className="chip chip-red">{result.invalid} invalid</span>}
      </div>
      {result.warnings.map((w) => (
        <p className="muted small" key={w}>
          {w}
        </p>
      ))}
      {result.errors.length > 0 && (
        <details className="row-errors">
          <summary>
            Show {plural(result.invalid, 'skipped row')}
            {result.errorsTruncated ? ' (first 100)' : ''}
          </summary>
          <ul className="error-list">
            {result.errors.map((e) => (
              <li key={`${e.line}`}>{describeRowError(e)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
