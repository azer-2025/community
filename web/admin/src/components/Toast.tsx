import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from 'react';

type ToastItem = { id: number; text: string; kind: 'ok' | 'err'; leaving?: boolean };
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++seq.current;
    setItems((s) => [...s, { id, text, kind }]);
    const stay = kind === 'err' ? 4200 : 2400;
    setTimeout(() => setItems((s) => s.map((t) => (t.id === id ? { ...t, leaving: true } : t))), stay);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), stay + 200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}${t.leaving ? ' leaving' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
