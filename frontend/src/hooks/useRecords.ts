import { useEffect, useState } from 'react';
import { api, type ListParams } from '../api/client';
import type { Page, StoredRecord } from '../api/types';

export interface RecordsState {
  data: Page<StoredRecord> | null;
  loading: boolean;
  error: string | null;
}

/**
 * Fetches one page of records. Keeps showing the previous page while the next one loads
 * (no flicker), and aborts the in-flight request when the query changes, so a slow
 * response for an old search term can never overwrite a newer one.
 */
export function useRecords(params: ListParams, reloadToken: number): RecordsState {
  const [state, setState] = useState<RecordsState>({ data: null, loading: true, error: null });
  const { page, pageSize, q } = params;

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    api
      .listRecords({ page, pageSize, q }, controller.signal)
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setState((s) => ({ ...s, loading: false, error: err.message }));
      });
    return () => controller.abort();
  }, [page, pageSize, q, reloadToken]);

  return state;
}
