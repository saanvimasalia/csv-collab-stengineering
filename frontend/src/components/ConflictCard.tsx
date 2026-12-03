import { COMPARED_FIELDS, type ResolutionChoice } from '../api/types';
import { FIELD_LABELS, timeAgo } from '../lib/format';
import type { ConflictEntry } from '../state/conflicts';
import { DiffText } from './DiffText';

interface Props {
  conflict: ConflictEntry;
  busy: boolean;
  now: number;
  onResolve: (id: number, choice: ResolutionChoice) => void;
}

const RESOLUTION_LABEL = {
  keep_existing: 'kept the current version',
  use_incoming: 'applied the uploaded version',
  auto_identical: 'closed automatically (record already matches)',
} as const;

export function ConflictCard({ conflict: c, busy, now, onResolve }: Props) {
  const resolved = c.status === 'resolved';
  const unchanged = COMPARED_FIELDS.filter((f) => !c.changedFields.includes(f));

  return (
    <article className={`conflict${resolved ? ' resolved' : ''}`} aria-label={`Conflict on record ${c.recordId}`}>
      <header className="conflict-head">
        <div>
          <strong>Record #{c.recordId}</strong>
          {c.changedFields.map((f) => (
            <span key={f} className="chip chip-amber chip-sm">
              {FIELD_LABELS[f]}
            </span>
          ))}
        </div>
        <span className="muted small">
          {c.createdBy} · {timeAgo(c.createdAt, now)}
        </span>
      </header>

      <div className="diff-grid" role="table" aria-label="Changes">
        <div className="diff-col-head" role="columnheader">
          Current <span className="muted">(v{c.baseVersion})</span>
        </div>
        <div className="diff-col-head" role="columnheader">
          Uploaded
        </div>
        {c.changedFields.map((f) => (
          <div className="diff-row" role="row" key={f}>
            <div className="diff-field">{FIELD_LABELS[f]}</div>
            <div className="diff-cell old" role="cell" data-testid={`old-${f}`}>
              <DiffText oldText={c.existing[f]} newText={c.incoming[f]} side="old" />
            </div>
            <div className="diff-cell new" role="cell" data-testid={`new-${f}`}>
              <DiffText oldText={c.existing[f]} newText={c.incoming[f]} side="new" />
            </div>
          </div>
        ))}
      </div>
      {unchanged.length > 0 && (
        <p className="muted small">Unchanged: {unchanged.map((f) => FIELD_LABELS[f]).join(', ')}</p>
      )}

      {resolved ? (
        <p className="resolved-note" role="status">
          ✓ {c.resolvedBy} {c.resolution ? RESOLUTION_LABEL[c.resolution] : 'resolved this'}
        </p>
      ) : (
        <div className="conflict-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => onResolve(c.id, 'existing')}
            aria-label={`Keep current version of record ${c.recordId}`}
          >
            Keep current
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => onResolve(c.id, 'incoming')}
            aria-label={`Use uploaded version of record ${c.recordId}`}
          >
            Use uploaded
          </button>
        </div>
      )}
    </article>
  );
}
