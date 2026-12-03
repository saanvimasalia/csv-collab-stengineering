import type { AuditEntry } from '../api/types';
import { describeAudit, timeAgo } from '../lib/format';

export function ActivityFeed({ entries, now }: { entries: AuditEntry[]; now: number }) {
  return (
    <section className="card activity" aria-labelledby="activity-title">
      <div className="card-head">
        <h2 id="activity-title">Activity</h2>
        <span className="muted small">Audit trail of every change</span>
      </div>
      {entries.length === 0 ? (
        <p className="empty">Nothing yet.</p>
      ) : (
        <ol className="feed">
          {entries.map((e) => (
            <li key={e.id}>
              <span>
                <strong>{e.actor}</strong> {describeAudit(e)}
              </span>
              <time className="muted small" dateTime={e.at}>
                {timeAgo(e.at, now)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
