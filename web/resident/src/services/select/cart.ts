import { useSyncExternalStore } from 'react';

/** 每日优选的购物车：只存在这台手机上（商品编号 → 份数），结算时一次下单，下完清空。 */
const KEY = 'hys-select-cart';
type Cart = Record<string, number>;
const listeners = new Set<() => void>();

function read(): Cart {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Cart;
  } catch {
    return {};
  }
}

let cache = read();

function write(next: Cart) {
  cache = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  for (const fn of listeners) fn();
}

export const cart = {
  get: () => cache,
  set(id: number, qty: number) {
    const next = { ...cache };
    if (qty > 0) next[id] = qty;
    else delete next[id];
    write(next);
  },
  add(id: number, qty = 1) {
    cart.set(id, (cache[id] ?? 0) + qty);
  },
  clear: () => write({}),
};

export function useCart(): Cart {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => cache,
  );
}
