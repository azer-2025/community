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

export type ButlerSessionAction =
  | { type: 'new' }
  | { type: 'open'; id: number }
  | { type: 'deleted'; id: number };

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

export const listButlerSessions = () => api<{ items: ButlerConversation[] }>(API);
export const getButlerSession = (id: number) => api<ButlerConversationDetail>(`${API}/${id}`);
export const deleteButlerSession = (id: number) => api<void>(`${API}/${id}`, { method: 'DELETE' });
