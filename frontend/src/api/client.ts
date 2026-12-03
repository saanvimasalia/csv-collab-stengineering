import type { AuditEntry, Conflict, Page, ResolutionChoice, StoredRecord, UploadResult } from './types';

/** An error response from the API, carrying its stable `code` and optional `details`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let clientName = 'anonymous';
/** The display name sent with every request so the server can attribute actions. */
export function setClientName(name: string): void {
  clientName = name;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const err = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
  if (err?.code) return new ApiError(status, err.code, err.message ?? 'Request failed', err.details);
  if (status === 0) return new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection.');
  return new ApiError(status, 'HTTP_' + status, `Request failed (${status})`);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-client-name': clientName };
  if (init.body !== undefined && !(init.body instanceof FormData)) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw toApiError(0, null);
  }
  const text = await res.text();
  const body = text ? parseJson(text) : null;
  if (!res.ok) throw toApiError(res.status, body);
  return body as T;
}

export interface ListParams {
  page: number;
  pageSize: number;
  q: string;
}

export function recordsUrl({ page, pageSize, q }: ListParams): string {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (q.trim()) params.set('q', q.trim());
  return `/api/records?${params}`;
}

export const api = {
  listRecords: (params: ListParams, signal?: AbortSignal) => request<Page<StoredRecord>>(recordsUrl(params), { signal }),

  updateRecord: (id: number, data: Omit<StoredRecord, 'id' | 'updatedAt' | 'updatedBy'>) =>
    request<{ record: StoredRecord; changed: boolean; affected: Conflict[] }>(`/api/records/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  listConflicts: () => request<{ data: Conflict[] }>('/api/conflicts').then((r) => r.data),

  resolveConflict: (id: number, choice: ResolutionChoice) =>
    request<{ conflict: Conflict; record: StoredRecord; affected: Conflict[] }>(`/api/conflicts/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ choice }),
    }),

  resolveBulk: (ids: number[], choice: ResolutionChoice) =>
    request<{ resolved: number[]; failed: Array<{ id: number; code: string; message: string }> }>(
      '/api/conflicts/resolve-bulk',
      { method: 'POST', body: JSON.stringify({ ids, choice }) },
    ),

  listAudit: (limit = 25) => request<{ data: AuditEntry[] }>(`/api/audit?limit=${limit}`).then((r) => r.data),
};

export interface UploadHandle {
  promise: Promise<UploadResult>;
  abort: () => void;
}

/**
 * Uploads with XMLHttpRequest rather than fetch, because fetch cannot report upload
 * progress. The socket id lets the server send processing progress to this tab only.
 */
export function uploadFile(
  file: File,
  opts: { socketId?: string; uploadToken: string; onUploadProgress?: (fraction: number) => void },
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<UploadResult>((resolve, reject) => {
    xhr.open('POST', '/api/uploads');
    xhr.setRequestHeader('x-client-name', clientName);
    xhr.setRequestHeader('x-upload-token', opts.uploadToken);
    if (opts.socketId) xhr.setRequestHeader('x-socket-id', opts.socketId);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onUploadProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      const body = parseJson(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as UploadResult);
      else reject(toApiError(xhr.status, body));
    };
    xhr.onerror = () => reject(toApiError(0, null));
    xhr.onabort = () => reject(new ApiError(0, 'ABORTED', 'Upload cancelled.'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
