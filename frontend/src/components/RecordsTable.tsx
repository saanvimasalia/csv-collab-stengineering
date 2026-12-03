import type { StoredRecord } from '../api/types';
import { oneLine } from '../lib/format';

interface Props {
  records: StoredRecord[];
  loading: boolean;
  query: string;
  highlightIds: Set<number>;
  onEdit: (record: StoredRecord) => void;
}

export function RecordsTable({ records, loading, query, highlightIds, onEdit }: Props) {
  if (!loading && records.length === 0) {
    return (
      <p className="empty" role="status">
        {query ? `No records match "${query}".` : 'No data yet. Upload a CSV to get started.'}
      </p>
    );
  }

  return (
    <div className={`table-wrap${loading ? ' is-loading' : ''}`} aria-busy={loading}>
      <table className="records">
        <thead>
          <tr>
            <th scope="col" className="num">ID</th>
            <th scope="col" className="num">Post</th>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col" className="col-body">Body</th>
            <th scope="col" className="col-meta">Last change</th>
            <th scope="col"><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} className={highlightIds.has(r.id) ? 'flash' : undefined}>
              <td className="num">
                {r.id}
                {r.hasPendingConflict && (
                  <span className="chip chip-amber chip-sm" title="This record has a pending conflict">
                    conflict
                  </span>
                )}
              </td>
              <td className="num">{r.postId}</td>
              <td className="cell-name" title={r.name}>{r.name}</td>
              <td className="cell-email" title={r.email}>{r.email}</td>
              <td className="col-body" title={oneLine(r.body)}>
                <span className="clamp">{oneLine(r.body)}</span>
              </td>
              <td className="col-meta muted small">
                v{r.version}
                {r.updatedBy ? ` · ${r.updatedBy}` : ''}
              </td>
              <td>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(r)} aria-label={`Edit record ${r.id}`}>
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
