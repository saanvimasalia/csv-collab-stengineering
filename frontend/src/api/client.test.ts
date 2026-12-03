import { ApiError, api, recordsUrl, setClientName, toApiError } from './client';

describe('recordsUrl', () => {
  it('builds the listing URL and omits an empty search', () => {
    expect(recordsUrl({ page: 2, pageSize: 50, q: '' })).toBe('/api/records?page=2&pageSize=50');
    expect(recordsUrl({ page: 1, pageSize: 20, q: '  a&b ' })).toBe('/api/records?page=1&pageSize=20&q=a%26b');
  });
});

describe('toApiError', () => {
  it('uses the server error code, message and details', () => {
    const e = toApiError(409, { error: { code: 'ALREADY_RESOLVED', message: 'done by Bob', details: { x: 1 } } });
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 409, code: 'ALREADY_RESOLVED', message: 'done by Bob', details: { x: 1 } });
  });
  it('falls back for non-JSON errors', () => expect(toApiError(502, null)).toMatchObject({ code: 'HTTP_502' }));
  it('explains network failures', () => expect(toApiError(0, null).message).toMatch(/reach the server/));
});

describe('api requests', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the client name and JSON body', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ conflict: {}, record: {}, affected: [] }), { status: 200 }),
    );
    setClientName('Alice');
    await api.resolveConflict(5, 'incoming');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/conflicts/5/resolve');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ choice: 'incoming' }));
    expect((init?.headers as Record<string, string>)['x-client-name']).toBe('Alice');
    expect((init?.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('throws ApiError for error responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'VERSION_CONFLICT', message: 'stale' } }), { status: 409 }),
    );
    await expect(api.updateRecord(1, { version: 1, postId: 1, name: 'n', email: 'a@b.co', body: 'b' })).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      status: 409,
    });
  });

  it('maps a network failure to a friendly ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.listConflicts()).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('lets AbortError through so cancelled searches are ignored', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await expect(api.listRecords({ page: 1, pageSize: 20, q: '' })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
