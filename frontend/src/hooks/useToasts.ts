import { useCallback, useRef, useState } from 'react';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

export function useToasts(durationMs = 5000) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

  const push = useCallback(
    (kind: ToastKind, text: string) => {
      const id = nextId.current++;
      setToasts((ts) => [...ts.slice(-3), { id, kind, text }]); // keep at most 4 on screen
      setTimeout(() => dismiss(id), kind === 'error' ? durationMs * 2 : durationMs);
    },
    [dismiss, durationMs],
  );

  return { toasts, push, dismiss };
}
