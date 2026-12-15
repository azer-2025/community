import { type ReactNode, useEffect, useRef } from 'react';
import { IosSheet } from './FamilyControls';

export default function ActionSheet({
  title,
  subtitle,
  busy = false,
  footer,
  maple = false,
  onClose,
  returnFocus,
  initialFocusLabel,
  children,
}: {
  title: string;
  subtitle?: string;
  busy?: boolean;
  footer?: ReactNode;
  maple?: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  initialFocusLabel?: string;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef(returnFocus());
  const preferred = useRef(initialFocusLabel);
  useEffect(() => {
    const previous = trigger.current;
    const root = anchor.current?.closest<HTMLElement>('[role="dialog"]');
    if (!root) return;
    const focusables = () =>
      [
        ...root.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), textarea, select'),
      ].filter(
        (element) => element.tabIndex >= 0 && element.getClientRects().length > 0 && !element.closest('[inert]'),
      );
    const focus = requestAnimationFrame(() => {
      const target = preferred.current
        ? focusables().find((field) => field.getAttribute('aria-label') === preferred.current)
        : undefined;
      (target || root.querySelector<HTMLButtonElement>('.ap-sheet-x') || focusables()[0])?.focus({
        preventScroll: true,
      });
    });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const list = focusables();
      const first = list[0];
      const last = list.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    root.addEventListener('keydown', trap);
    return () => {
      cancelAnimationFrame(focus);
      root.removeEventListener('keydown', trap);
      requestAnimationFrame(() => {
        if (previous?.isConnected) previous.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <IosSheet
      className={maple ? 'fa-sheet fa-maple-sheet' : 'fa-sheet'}
      title={title}
      subtitle={subtitle}
      busy={busy}
      footer={footer}
      onClose={onClose}
    >
      <div ref={anchor}>{children}</div>
    </IosSheet>
  );
}
