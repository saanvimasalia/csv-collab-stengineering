import { useCallback, useEffect, useReducer, useState } from 'react';
import { ApiError, api, setClientName } from './api/client';
import type { AuditEntry, Conflict, ResolutionChoice, StoredRecord, UploadResult } from './api/types';
import { ActivityFeed } from './components/ActivityFeed';
import { ConflictPanel } from './components/ConflictPanel';
import { EditDialog } from './components/EditDialog';
import { Header } from './components/Header';
import { Pagination } from './components/Pagination';
import { RecordsTable } from './components/RecordsTable';
import { SearchBar } from './components/SearchBar';
import { Toasts } from './components/Toasts';
import { UploadPanel } from './components/UploadPanel';
import { useDebouncedCallback, useDebouncedValue, useNow } from './hooks/useDebounce';
import { useRecords } from './hooks/useRecords';
import { useSocket } from './hooks/useSocket';
import { useToasts } from './hooks/useToasts';
import { plural } from './lib/format';
import { resolveClientName } from './lib/identity';
import { conflictsReducer, initialConflictsState, selectConflicts } from './state/conflicts';

const SEARCH_DEBOUNCE_MS = 300;
const HIGHLIGHT_MS = 2500;

function initClientName(): string {
  const name = resolveClientName(window.location.search, window.sessionStorage);
  setClientName(name);
  return name;
}

export default function App() {
  const [me] = useState(initClientName);
  const { socket, connected, users } = useSocket(me);
  const { toasts, push: toast, dismiss } = useToasts();
  const now = useNow(10_000);

  // ---- Records: server-side pagination + debounced search ------------------------------
  const [searchInput, setSearchInput] = useState('');
  const q = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [reloadToken, setReloadToken] = useState(0);
  const records = useRecords({ page, pageSize, q }, reloadToken);
  const reloadRecords = useDebouncedCallback(() => setReloadToken((t) => t + 1), 150);

  useEffect(() => setPage(1), [q]);
  useEffect(() => {
    // If data shrank under us (e.g. a narrower search), don't sit on an empty page.
    if (records.data && page > records.data.totalPages) setPage(records.data.totalPages);
  }, [records.data, page]);

  const [highlight, setHighlight] = useState<Set<number>>(new Set());
  const flash = useCallback((ids: number[]) => {
    setHighlight(new Set(ids));
    setTimeout(() => setHighlight(new Set()), HIGHLIGHT_MS);
  }, []);

  // ---- Conflicts ------------------------------------------------------------------------
  const [conflictState, dispatch] = useReducer(conflictsReducer, initialConflictsState);
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());
  const conflicts = selectConflicts(conflictState);

  const loadConflicts = useCallback(() => {
    api
      .listConflicts()
      .then((list) => dispatch({ type: 'loaded', conflicts: list, now: Date.now() }))
      .catch((err: Error) => toast('error', `Could not load conflicts: ${err.message}`));
  }, [toast]);

  useEffect(() => {
    const t = setInterval(() => dispatch({ type: 'expire', now: Date.now() }), 1000);
    return () => clearInterval(t);
  }, []);

  // ---- Audit trail ----------------------------------------------------------------------
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const reloadAudit = useDebouncedCallback(() => {
    api.listAudit(20).then(setAudit).catch(() => undefined);
  }, 250);

  // ---- Real-time events -----------------------------------------------------------------
  // Events are treated as "something changed" signals plus data to show immediately.
  // On every (re)connect we re-fetch, so a tab that was offline catches up.
  useEffect(() => {
    const onConnect = () => {
      loadConflicts();
      reloadRecords();
      reloadAudit();
    };
    const onRecordsChanged = (p: { reason: string; actor: string; recordIds?: number[] }) => {
      reloadRecords();
      reloadAudit();
      if (p.recordIds) flash(p.recordIds);
      if (p.actor !== me && p.reason === 'edit' && p.recordIds) toast('info', `${p.actor} edited record #${p.recordIds[0]}`);
    };
    const onConflictsCreated = (p: { conflicts: Conflict[] }) => {
      // The matching upload:completed event carries the toast, so this one stays quiet.
      dispatch({ type: 'upserted', conflicts: p.conflicts, now: Date.now() });
    };
    const onConflictsUpdated = (p: { actor: string; conflicts: Conflict[] }) => {
      dispatch({ type: 'upserted', conflicts: p.conflicts, now: Date.now() });
      reloadAudit();
      const theirs = p.conflicts.filter((c) => c.status === 'resolved' && c.resolvedBy === p.actor);
      if (p.actor !== me && theirs.length > 0) toast('info', `${p.actor} resolved ${plural(theirs.length, 'conflict')}`);
    };
    const onUploadCompleted = (p: { summary: UploadResult }) => {
      reloadAudit();
      const s = p.summary;
      if (s.uploadedBy === me) return;
      if (s.conflicts > 0) toast('warning', `${s.uploadedBy} uploaded ${s.filename}: ${plural(s.conflicts, 'conflict')} to review`);
      else toast('info', `${s.uploadedBy} uploaded ${s.filename}: ${s.inserted} new`);
    };

    socket.on('connect', onConnect);
    socket.on('records:changed', onRecordsChanged);
    socket.on('conflicts:created', onConflictsCreated);
    socket.on('conflicts:updated', onConflictsUpdated);
    socket.on('upload:completed', onUploadCompleted);
    return () => {
      socket.off('connect', onConnect);
      socket.off('records:changed', onRecordsChanged);
      socket.off('conflicts:created', onConflictsCreated);
      socket.off('conflicts:updated', onConflictsUpdated);
      socket.off('upload:completed', onUploadCompleted);
    };
  }, [socket, me, loadConflicts, reloadRecords, reloadAudit, flash, toast]);

  // Initial load (also covers the case where the socket can't connect).
  useEffect(() => {
    loadConflicts();
    reloadAudit();
  }, [loadConflicts, reloadAudit]);

  // ---- Actions --------------------------------------------------------------------------
  const setBusy = (ids: number[], on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  async function resolve(id: number, choice: ResolutionChoice) {
    setBusy([id], true);
    try {
      const res = await api.resolveConflict(id, choice);
      dispatch({ type: 'upserted', conflicts: [res.conflict, ...res.affected], now: Date.now() });
      if (choice === 'incoming') {
        reloadRecords();
        flash([res.record.id]);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_RESOLVED') {
        const latest = (err.details as { conflict?: Conflict })?.conflict;
        if (latest) dispatch({ type: 'upserted', conflicts: [latest], now: Date.now() });
        toast('warning', err.message);
      } else if (err instanceof ApiError && err.code === 'STALE_CONFLICT') {
        loadConflicts();
        toast('warning', err.message);
      } else {
        toast('error', err instanceof Error ? err.message : 'Could not resolve the conflict.');
      }
    } finally {
      setBusy([id], false);
    }
  }

  async function resolveMany(ids: number[], choice: ResolutionChoice) {
    setBusy(ids, true);
    try {
      const res = await api.resolveBulk(ids, choice);
      if (res.failed.length > 0) {
        toast('warning', `${plural(res.resolved.length, 'conflict')} resolved; ${res.failed.length} had already been handled by someone else.`);
      } else {
        toast('success', `Resolved ${plural(res.resolved.length, 'conflict')}.`);
      }
      loadConflicts();
      if (choice === 'incoming') reloadRecords();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Bulk resolve failed.');
    } finally {
      setBusy(ids, false);
    }
  }

  const [editing, setEditing] = useState<StoredRecord | null>(null);

  function onUploaded(result: UploadResult) {
    reloadRecords();
    reloadAudit();
    if (result.conflicts > 0) loadConflicts();
  }

  const data = records.data;

  return (
    <>
      <Header me={me} connected={connected} users={users} />
      <main className="layout">
        <div className="main-col">
          <UploadPanel socket={socket} onComplete={onUploaded} />

          <section className="card" aria-label="Records">
            <div className="card-head toolbar">
              <h2>Records</h2>
              <SearchBar value={searchInput} onChange={setSearchInput} loading={records.loading && !!searchInput} />
            </div>
            {records.error && (
              <p className="alert alert-error" role="alert">
                Could not load records: {records.error}{' '}
                <button type="button" className="link-button" onClick={() => setReloadToken((t) => t + 1)}>
                  Retry
                </button>
              </p>
            )}
            {data ? (
              <>
                <RecordsTable records={data.data} loading={records.loading} query={q} highlightIds={highlight} onEdit={setEditing} />
                <Pagination
                  page={data.page}
                  pageSize={data.pageSize}
                  total={data.total}
                  totalPages={data.totalPages}
                  onPageChange={setPage}
                  onPageSizeChange={(s) => {
                    setPageSize(s);
                    setPage(1);
                  }}
                />
              </>
            ) : (
              !records.error && <p className="empty">Loading…</p>
            )}
          </section>
        </div>

        <aside className="side-col">
          <ConflictPanel conflicts={conflicts} busyIds={busyIds} now={now} onResolve={resolve} onResolveMany={resolveMany} />
          <ActivityFeed entries={audit} now={now} />
        </aside>
      </main>

      {editing && (
        <EditDialog
          record={editing}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            reloadRecords();
            flash([r.id]);
          }}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
