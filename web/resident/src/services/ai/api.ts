import { api } from '../../api/client';

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
}

export const BASE = '/s/ai';
const API = '/api/ai/conversations';

export const listConversations = () => api<{ items: Conversation[] }>(API);
export const createConversation = () => api<Conversation>(API, { method: 'POST', json: { title: '新会话' } });
export const getConversation = (id: number) => api<ConversationDetail>(`${API}/${id}`);
export const deleteConversation = (id: number) => api<void>(`${API}/${id}`, { method: 'DELETE' });
export const sendMessage = (id: number, text: string) =>
  api<{ conversation: Conversation; user: Message; assistant: Message }>(`${API}/${id}/messages`, {
    method: 'POST',
    json: { text },
    signal: AbortSignal.timeout(100_000),
  });
