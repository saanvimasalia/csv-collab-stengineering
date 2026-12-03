import { act, renderHook } from '@testing-library/react';
import { useDebouncedCallback, useDebouncedValue } from './useDebounce';

describe('useDebouncedValue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('only updates after the value stops changing', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 300), { initialProps: { v: 'a' } });
    rerender({ v: 'ab' });
    act(() => vi.advanceTimersByTime(200));
    rerender({ v: 'abc' });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toBe('a'); // still typing
    act(() => vi.advanceTimersByTime(100));
    expect(result.current).toBe('abc'); // one request for the final term
  });
});

describe('useDebouncedCallback', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('coalesces a burst of calls into one', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useDebouncedCallback(fn, 150));
    result.current();
    result.current();
    result.current();
    act(() => vi.advanceTimersByTime(150));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keeps a stable identity across renders', () => {
    const { result, rerender } = renderHook(() => useDebouncedCallback(() => undefined, 100));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
