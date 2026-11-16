import { api } from '../../api/client';

const BASE = '/api/picturebook';

export interface Question {
  q: string;
  options: string[];
  /** 答完才有 */
  answer?: number;
  why?: string;
}

export interface Book {
  id: number;
  title: string;
  theme: string;
  hero: string;
  age: number;
  /** writing 写故事、drawing 画插图、done 做好了、failed 没做出来、blocked 故事没通过内容安全 */
  status: 'writing' | 'drawing' | 'done' | 'failed' | 'blocked';
  error: string;
  page_count: number;
  drawn: number;
  cover: string | null;
  read: boolean;
  created_at: string;
  ai_label: string;
  pages?: { no: number; text: string; status: 'queued' | 'done' | 'failed'; image: string | null }[];
  questions?: Question[];
  answers?: number[];
}

export interface Home {
  nickname: string;
  themes: string[];
  heroes: string[];
  age: number;
  ages: [number, number];
  hero_max: number;
  shelf_max: number;
  books: Book[];
}

// 孩子（儿童令牌）
export const kidsHome = () => api<Home>(`${BASE}/kids/home`);
export const makeBook = (body: { theme: string; hero: string; age: number }) =>
  api<Book>(`${BASE}/kids/books`, { method: 'POST', json: body });
export const getBook = (id: number) => api<Book>(`${BASE}/kids/books/${id}`);
export const redraw = (id: number) => api<Book>(`${BASE}/kids/books/${id}/redraw`, { method: 'POST' });
export const answer = (id: number, answers: number[]) =>
  api<Book & { right: number }>(`${BASE}/kids/books/${id}/answers`, { method: 'POST', json: { answers } });
export const deleteBook = (id: number) => api(`${BASE}/kids/books/${id}`, { method: 'DELETE' });

// 家长（居民令牌）
export const childBooks = (childId: number) =>
  api<{ child: { id: number; nickname: string; grade: string }; books: Book[] }>(`${BASE}/children/${childId}/books`);
export const childBook = (childId: number, id: number) => api<Book>(`${BASE}/children/${childId}/books/${id}`);
