import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

/** 底部轻提示：一次只显示一条，新的顶掉旧的。失败的提示停留久一点，看得完。 */
type Show = (text: string, kind?: 'ok' | 'err') => void;
const ToastCtx = createContext<Show>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string; on: boolean }>();
  const seq = useRef(0);
  const timers = useRef<number[]>([]);
  const clear = useCallback(() => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  }, []);
  const show = useCallback<Show>(
    (text, kind = 'ok') => {
      clear();
      const id = ++seq.current;
      const stay = kind === 'err' ? 3600 : 2000;
      setToast({ id, text, on: true });
      timers.current = [
        window.setTimeout(() => setToast((t) => (t?.id === id ? { ...t, on: false } : t)), stay),
        window.setTimeout(() => setToast((t) => (t?.id === id ? undefined : t)), stay + 240),
      ];
    },
    [clear],
  );
  useEffect(() => clear, [clear]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && (
        <div key={toast.id} className={`r-toast${toast.on ? ' on' : ''}`} role="status">
          {toast.text}
        </div>
      )}
    </ToastCtx.Provider>
  );
}
