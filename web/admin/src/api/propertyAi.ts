import { api } from './client';

export interface Proposal {
  id: number;
  label: string;
  kind: string;
}
export interface RecordCard {
  title: string;
  detail: string;
  analysis: string;
  reply: string;
  actions: Proposal[];
  images: string[];
  url: string;
  notice?: 'notice' | 'activity';
}
export interface Answer {
  id: number;
  topic: string;
  scope: string;
  exportable: boolean;
  title: string;
  path: string;
  answer: string;
  model: boolean;
  cards: RecordCard[];
  total: number;
  next_offset: number | null;
}
export const ask = (question: string, page: string, previous?: number, offset = 0) =>
  api<Answer>('/api/property-ai/ask', { method: 'POST', json: { question, page, previous, offset } });
export const confirmProposal = (id: number, body: Record<string, unknown>) =>
  api<{ target: number; message: string }>('/api/property-ai/confirm/' + id, {
    method: 'POST',
    json: { ...body, confirm: true },
  });
