import { api } from '../../api/client';

export interface ButlerConversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ButlerMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface ButlerConversationDetail {
  conversation: ButlerConversation;
  messages: ButlerMessage[];
}

export type ButlerSessionAction = { type: 'new' } | { type: 'open'; id: number } | { type: 'deleted'; id: number };

export const BUTLER_SESSION_EVENT = 'hys:butler-session';

let pendingAction: ButlerSessionAction | null = null;
let currentSessionId: number | null = null;

export const getActiveButlerSessionId = () => currentSessionId;
export const setActiveButlerSessionId = (id: number | null) => {
  currentSessionId = id;
};

export function emitButlerSession(action: ButlerSessionAction) {
  pendingAction = action;
  window.dispatchEvent(new CustomEvent<ButlerSessionAction>(BUTLER_SESSION_EVENT, { detail: action }));
}

export function consumePendingButlerSession(): ButlerSessionAction | null {
  const next = pendingAction;
  pendingAction = null;
  return next;
}

const API = '/api/ai/conversations';
const PIN_KEY = 'hys_butler_pinned_ids_v1';

export const listButlerSessions = () => api<{ items: ButlerConversation[] }>(API);
export const getButlerSession = (id: number) => api<ButlerConversationDetail>(`${API}/${id}`);
export const deleteButlerSession = (id: number) => api<void>(`${API}/${id}`, { method: 'DELETE' });

export function getPinnedButlerIds(): number[] {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

export function togglePinnedButlerId(id: number): number[] {
  const cur = getPinnedButlerIds();
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(next));
  } catch {
    // 忽略隐私模式存储异常
  }
  return next;
}
