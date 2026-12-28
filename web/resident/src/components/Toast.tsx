import { AlertCircle, Check } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** 顶部苹果液态玻璃轻提示：一次只显示一条，新的顶掉旧的。失败的提示停留久一点，看得完。 */
type Show = (text: string, kind?: 'ok' | 'err') => void;
const ToastCtx = createContext<Show>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string; kind: 'ok' | 'err'; on: boolean }>();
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
      const stay = kind === 'err' ? 3600 : 2100;
      setToast({ id, text, kind, on: true });
      timers.current = [
        window.setTimeout(() => setToast((t) => (t?.id === id ? { ...t, on: false } : t)), stay),
        window.setTimeout(() => setToast((t) => (t?.id === id ? undefined : t)), stay + 260),
      ];
    },
    [clear],
  );
  useEffect(() => clear, [clear]);

  const pill = toast ? (
    <div
      key={toast.id}
      className={`r-toast r-toast-${toast.kind}${toast.on ? ' on' : ''}`}
      role="status"
      aria-live="polite"
    >
      <span className="r-toast-ic" aria-hidden="true">
        {toast.kind === 'err' ? <AlertCircle size={13} strokeWidth={2.6} /> : <Check size={13} strokeWidth={3} />}
      </span>
      <span className="r-toast-tx">{toast.text}</span>
    </div>
  ) : null;

  return (
    <ToastCtx.Provider value={show}>
      {children}
      {pill && typeof document !== 'undefined' ? createPortal(pill, document.body) : pill}
    </ToastCtx.Provider>
  );
}
