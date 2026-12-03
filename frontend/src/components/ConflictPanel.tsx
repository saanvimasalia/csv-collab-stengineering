import type { ResolutionChoice } from '../api/types';
import { groupByUpload, type ConflictEntry } from '../state/conflicts';
import { ConflictCard } from './ConflictCard';

interface Props {
  conflicts: ConflictEntry[];
  busyIds: Set<number>;
  now: number;
  onResolve: (id: number, choice: ResolutionChoice) => void;
  onResolveMany: (ids: number[], choice: ResolutionChoice) => void;
}

export function ConflictPanel({ conflicts, busyIds, now, onResolve, onResolveMany }: Props) {
  const pendingCount = conflicts.filter((c) => c.status === 'pending').length;
  const groups = groupByUpload(conflicts);

  return (
    <section className="card conflicts" aria-labelledby="conflicts-title">
      <div className="card-head">
        <h2 id="conflicts-title">
          Conflicts{' '}
          <span className={`count${pendingCount ? ' count-amber' : ''}`} aria-label={`${pendingCount} pending`}>
            {pendingCount}
          </span>
        </h2>
        <span className="muted small">Same id, different data. Nothing changes until someone decides.</span>
      </div>

      {conflicts.length === 0 && (
        <p className="empty">No conflicts. Upload a file that changes existing records to see one here.</p>
      )}

      {groups.map((g) => {
        const pendingIds = g.conflicts.filter((c) => c.status === 'pending').map((c) => c.id);
        const groupBusy = pendingIds.some((id) => busyIds.has(id));
        return (
          <div className="conflict-group" key={g.uploadId}>
            <div className="group-head">
              <div>
                <strong>{g.filename}</strong>
                <span className="muted small">
                  {' '}
                  uploaded by {g.createdBy} · {pendingIds.length} pending
                </span>
              </div>
              {pendingIds.length > 1 && (
                <div className="group-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={groupBusy}
                    onClick={() => onResolveMany(pendingIds, 'existing')}
                  >
                    Keep all current
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={groupBusy}
                    onClick={() => onResolveMany(pendingIds, 'incoming')}
                  >
                    Use all uploaded
                  </button>
                </div>
              )}
            </div>
            {g.conflicts.map((c) => (
              <ConflictCard key={c.id} conflict={c} busy={busyIds.has(c.id)} now={now} onResolve={onResolve} />
            ))}
          </div>
        );
      })}
    </section>
  );
}
