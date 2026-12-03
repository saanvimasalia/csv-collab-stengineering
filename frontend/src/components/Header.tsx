import type { PresenceUser } from '../api/types';

interface Props {
  me: string;
  connected: boolean;
  users: PresenceUser[];
}

const initials = (name: string) =>
  name
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';

export function Header({ me, connected, users }: Props) {
  // Several sockets can share a name (e.g. a reload); show each name once.
  const names = [...new Set(users.map((u) => u.name))];
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo" aria-hidden>
          <svg viewBox="0 0 32 32">
            <rect width="32" height="32" rx="7" />
            <path d="M9 11h14M9 16h14M9 21h9" />
          </svg>
        </span>
        <div>
          <h1>CSV Collab</h1>
          <span className="muted small">Shared comments dataset</span>
        </div>
      </div>
      <div className="presence">
        <span className={`status ${connected ? 'online' : 'offline'}`} role="status">
          <span className="dot" aria-hidden /> {connected ? 'Live' : 'Reconnecting…'}
        </span>
        <ul className="avatars" aria-label="People online">
          {names.map((n) => (
            <li key={n} className={n === me ? 'me' : undefined} title={n === me ? `${n} (you)` : n}>
              <span className="avatar">{initials(n)}</span>
              <span className="avatar-name">
                {n}
                {n === me ? ' (you)' : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </header>
  );
}
