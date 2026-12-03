# CSV Collab

Upload a CSV, browse and search it, and collaborate on it in real time. When two people upload
overlapping data, the app detects the conflicting records and shows a live diff to everyone, and
any user can choose which version to keep. Updates reach every open browser within milliseconds.

- **Frontend:** React 19 + TypeScript (Vite), Socket.IO client
- **Backend:** Node.js + TypeScript, Express, Socket.IO, PostgreSQL 16
- **Tests:** Vitest. 151 backend tests (unit + integration against real Postgres) and 95 frontend tests (React Testing Library)

---

## 1. Quick start (Docker)

Requirements: Docker with Compose v2.

```bash
git clone <this-repo-url> csv-collab
cd csv-collab
docker compose up --build
```

Open **http://localhost:8080**. The API is also exposed on http://localhost:3000 (e.g. `/api/health`).

| Service    | What it is                                                      | Port |
|------------|-----------------------------------------------------------------|------|
| `frontend` | nginx serving the built React app; proxies `/api` and `/socket.io` to the backend | 8080 |
| `backend`  | Express REST API + Socket.IO server                             | 3000 |
| `db`       | PostgreSQL 16 (data kept in the `db-data` volume)               | none |

Start order is enforced with health checks: `db`, then `backend`, then `frontend`. The schema is
created automatically on backend start-up.

To start over with an empty database: `docker compose down -v`.

## 2. Running the tests

**In Docker (no local Node needed):**

```bash
docker compose --profile test run --rm backend-test    # starts a throwaway Postgres for integration tests
docker compose --profile test run --rm frontend-test
```

**Locally (Node 20+):**

```bash
cd backend && npm ci
npm run test:unit                                             # no database needed
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/test_db npm test   # unit + integration

cd ../frontend && npm ci && npm test
```

Integration tests are skipped (with a warning) when `TEST_DATABASE_URL` is not set. The database
named there is **wiped** by the tests, so point it at a dedicated test database.

## 3. Local development without Docker

```bash
# Postgres must be running; pg_trgm extension must be available (it ships with standard Postgres).
cd backend && npm ci
DATABASE_URL=postgres://user:pass@localhost:5432/csvcollab npm run dev     # http://localhost:3000

cd frontend && npm ci && npm run dev                                       # http://localhost:5173
```

The Vite dev server proxies `/api` and `/socket.io` to `localhost:3000`, so the browser uses a
single origin, the same as in production behind nginx.

## 4. Demo walkthrough (two browser sessions)

The `sample-data/` folder contains the provided `data.csv` plus files made for the demo
(regenerate with `python3 scripts/make_demo_files.py`):

| File | Contents (relative to `data.csv`) |
|------|-----------------------------------|
| `data_tab_a.csv` | changes ids 1 (email), 2 (name), 3 (body), 10 (postId + email); adds 501–503; one bad email; one duplicate id |
| `data_tab_b.csv` | changes id 1 *differently from A*, 3 (name), 20 (body); adds 503 (different from A's) and 504 |
| `invalid/*` | wrong header, malformed quotes, header only, empty, every row invalid, a `.txt` file |

1. Open **http://localhost:8080/?name=Alice** in one window and **http://localhost:8080/?name=Bob**
   in another (a private window or a second browser works well). Each tab shows both users online.
   Without `?name=` each tab gets a random name such as `User-4F2A`.
2. Alice uploads `data.csv`: 500 rows inserted, with progress shown. Bob's table fills in at once.
3. Show search (`gardner`, `42`, `%`) and pagination in either tab.
4. **Conflicting uploads:** Alice uploads `data_tab_a.csv` and Bob uploads `data_tab_b.csv`, at
   the same time if you like. Both tabs immediately show the conflict panel with a word-level diff.
   Record #1 gets two conflicts (one per upload), and records with pending conflicts are flagged
   in the table.
5. Alice clicks **Use uploaded** on record #1. Bob's tab shows "Alice applied the uploaded version",
   the row flashes, and Bob's own conflict for record #1 is re-based onto Alice's version.
6. Both click the same conflict at the same time: one wins, and the other is told
   "already resolved by …".
7. Both open **Edit** on the same row and save different values: the second saver sees what
   changed and chooses "keep theirs" or "save mine over theirs".
8. Upload files from `invalid/` to show validation. The **Activity** panel shows the audit trail.

## 5. Conflict-resolution design (and why)

```mermaid
sequenceDiagram
    participant A as Tab A (Alice)
    participant S as Server
    participant DB as Postgres
    participant B as Tab B (Bob)
    A->>S: POST /api/uploads (file)
    S->>S: parse + validate (no lock)
    S->>DB: BEGIN, take upload lock, SELECT existing rows FOR UPDATE
    S->>DB: insert new ids / skip identical / store differing rows as PENDING conflicts
    S->>DB: COMMIT
    S-->>A: 201 summary (+ progress events while saving)
    S-->>B: conflicts:created (both versions + changed fields)
    B->>S: POST /api/conflicts/7/resolve {choice}
    S->>DB: lock record, then conflict; check still pending and version unchanged
    S->>DB: apply, bump version, mark resolved, audit, re-base sibling conflicts
    S-->>A: conflicts:updated + records:changed
```

| # | Decision | Why |
|---|----------|-----|
| 1 | **The unique identifier is the CSV `id` column**, used as the primary key. | It is unique across the dataset; `postId` is not (5 comments per post). |
| 2 | **A row with an existing `id` but different content is never applied automatically.** It is stored as a *pending conflict* holding both versions, and the record stays unchanged until a person decides. | Silent overwrites lose data and "keep old" silently drops the upload. Neither is acceptable when correctness matters; a human makes the call, and it is auditable. |
| 3 | **Three buckets per row: new (insert), identical (skip), different (conflict).** The comparison is exact and case-sensitive on `postId, name, email, body` after trimming whitespace. | Re-uploading the same file is a no-op. A case change in an email is a real change, so it is shown rather than guessed away. |
| 4 | **Uploads write one at a time** (a Postgres transaction-level advisory lock around the write phase). Parsing and validation still run in parallel. | Two simultaneous uploads get a deterministic outcome: the second is compared against the first's committed result. No interleaving, no duplicate-key races. The lock is short-lived: a whole 500-row upload request, parsing included, takes about 30–70 ms. |
| 5 | **Rows are locked with `SELECT … FOR UPDATE` while being compared.** | A concurrent edit or resolution can't change a row between "compare" and "record the conflict". |
| 6 | **First decision wins.** Resolving locks the conflict row and re-checks it is still pending; a second, simultaneous click gets `409 ALREADY_RESOLVED` naming who resolved it. | Two people can't apply contradictory decisions. The loser is told exactly what happened and the UI updates to the winner's choice. |
| 7 | **Every record has a `version`** (optimistic concurrency). Edits send the version they started from; a mismatch returns `409` with the current record. | No lost updates when two people edit the same row. The UI shows a diff and lets the user choose, the same idea as upload conflicts. |
| 8 | **Multiple pending conflicts on one record are re-based.** When a record changes (resolved or edited), its other pending conflicts are re-compared against the new version: their diff is refreshed, or they are closed automatically if the uploaded version now matches. | The diff a user sees is always against the *current* data, so nobody approves a change based on a stale comparison. |
| 9 | **Duplicate pending conflicts are suppressed.** If the exact same incoming version is already waiting, it is counted as "already pending", not queued again. | Uploading the same file twice shouldn't double the review work. |
| 10 | **Locks are always taken in the same order (record, then conflict)** in every code path. | Prevents deadlocks between concurrent resolves and edits. |
| 11 | **Events are broadcast only after the transaction commits.** | Clients never see data that might roll back. |
| 12 | **Socket.IO is push-only; all writes go through REST.** On every (re)connect the client re-fetches state. | One code path for validation, transactions and auditing. A tab that was offline catches up instead of drifting. |
| 13 | **The client merges events idempotently** (a pure reducer, unit-tested): an event applied twice is harmless, and a resolved conflict can never be "resurrected" by a late response. | Socket events and HTTP responses can arrive in either order. |
| 14 | **Audit log.** Every upload, resolution, automatic close and edit is written in the same transaction as the change, with who and when. | Traceability: you can always answer "who changed this, and why is it this value?" |
| 15 | **No login.** Each tab sends a display name (`?name=` or a generated one, stored per tab in `sessionStorage`); the server sanitises it. | Keeps the demo simple. Authentication would replace this header in a real deployment. |

**Requirement check:** conflicting changes are detected per record and pushed to all sessions; the
diff UI appears without a refresh; users choose which version to keep; and updates are reflected in
under 3 s. Measured here at about 0.1–0.25 s end to end (browser to browser), and asserted in
`backend/tests/integration/realtime.test.ts`.

## 6. Upload validation

**Whole file rejected** (nothing stored), with a clear message:
not `.csv` (415) · larger than 10 MB (413) · empty · binary content · not UTF-8 ·
malformed CSV (e.g. unclosed quote) · missing or duplicate required columns · header but no rows ·
no valid rows at all (the per-row reasons are returned).

**Individual rows rejected** (valid rows are still imported; each skipped row is reported with its
line number and reason): `id` / `postId` not a whole number in 1…2,147,483,647 · any field empty ·
invalid email · name > 500, email > 254 or body > 10,000 characters · control characters (e.g. NUL)
· wrong number of columns · `id` repeated within the same file (the first occurrence is kept).

**Accepted:** header names in any order and any case, extra columns (ignored with a warning),
UTF-8 BOM (the provided `data.csv` has one), CRLF line endings, quoted fields with commas, quotes
and line breaks, blank lines (skipped with a warning).

The browser also checks the extension, size and header before uploading, for instant feedback.
The server repeats every check and is the authority.

**Upload progress** has two phases: bytes sent (from `XMLHttpRequest` upload events), then rows
saved (Socket.IO events from the server, sent only to the uploading tab and matched by an upload
token).

## 7. Listing and search

- Server-side pagination (`page`, `pageSize` ≤ 100) ordered by `id`, so only one page of rows is
  ever sent to the browser.
- Search is a case-insensitive substring match on name, email and body, backed by `pg_trgm` GIN
  indexes so it stays fast on large tables. A numeric query also matches `id` or `postId` exactly.
  `%` and `_` are escaped so they match literally, and all SQL is parameterised.
- The UI stays responsive: input is debounced (300 ms), outdated requests are cancelled with
  `AbortController`, and the previous page stays on screen (dimmed) while the next one loads.

## 8. API reference

All errors have the shape `{ "error": { "code": "…", "message": "…", "details": … } }`.
Send `x-client-name: <name>` to attribute actions.

| Method & path | Purpose |
|---|---|
| `POST /api/uploads` | multipart field `file`. Optional headers `x-socket-id`, `x-upload-token` for progress events. Returns the upload summary, row errors and warnings. |
| `GET /api/records?page=&pageSize=&q=` | Paginated, searchable list. Each record includes `version` and `hasPendingConflict`. |
| `GET /api/records/:id` | One record. |
| `PUT /api/records/:id` | Body `{ version, postId, name, email, body }`. `409 VERSION_CONFLICT` if stale. |
| `GET /api/conflicts?status=pending\|resolved` | Conflicts with both versions and `changedFields`. |
| `POST /api/conflicts/:id/resolve` | Body `{ choice: "existing" \| "incoming" }`. `409 ALREADY_RESOLVED` / `STALE_CONFLICT`. |
| `POST /api/conflicts/resolve-bulk` | Body `{ ids: number[], choice }`. Reports per-id failures. |
| `GET /api/audit?limit=` | Most recent audit entries. |
| `GET /api/health` | Liveness + database check. |

**Socket.IO events (server to client):** `presence`, `upload:progress` (uploader only),
`upload:completed`, `records:changed`, `conflicts:created`, `conflicts:updated`.

## 9. Project structure

```
backend/
  src/
    app.ts                 Express routes + error handling
    index.ts               server start-up, migrations, Socket.IO
    lib/                   pure logic: csv parsing, validation, comparison, query parsing
    services/              ingest (upload), conflicts (resolve/re-base), records (list/edit), audit
    db/                    schema (SQL), pool + transaction helper, row mappers
    realtime/              Socket.IO wiring + Notifier interface (faked in tests)
  tests/unit/              no database needed
  tests/integration/       real Postgres: uploads, records, conflicts, two-client realtime
frontend/
  src/
    App.tsx                state + real-time event wiring
    components/            UploadPanel, RecordsTable, Pagination, ConflictPanel/Card, DiffText, EditDialog, …
    state/conflicts.ts     pure reducer for merging live conflict events
    lib/                   word diff, CSV pre-checks, identity, formatting
  nginx.conf               static files + /api and websocket proxy
sample-data/               provided data.csv + demo and invalid files
docker-compose.yml
```

## 10. Assumptions and possible next steps

- The dataset schema is fixed to the sample's columns (`postId, id, name, email, body`).
- There is no authentication; display names are self-declared.
- Uploads are capped at 10 MB and parsed in memory. For much larger files I would stream-parse
  (the ingest already writes in chunks) and run ingestion as a background job.
- With several backend replicas, Socket.IO would need the Redis adapter so events reach clients
  connected to any instance. The database locking already works across instances.
- Possible next steps: field-level merge (take the email from one version and the body from the
  other), an undo for resolutions using the audit log, and end-to-end browser tests (Playwright)
  in CI.
