import { ApiError, api } from '../../api/client';

/** 家族回忆录（A，D-132）：接口见 backend/app/routers/memoir.py，规则见 docs/rules/memoir.md。 */
export const BASE = '/s/memoir';
const A = '/api/memoir';
/** 转文字、AI 整理要十几秒到半分钟 */
const SLOW = 120_000;

export interface Meta {
  default_chapters: string[];
  audio_types: string[];
  audio_max_mb: number;
  limits: {
    book_title: number;
    narrator: number;
    chapter_title: number;
    note: number;
    text: number;
    write_min: number;
    photos: number;
    caption: number;
    copies: number;
  };
  print_sizes: Record<string, string>;
}

export interface BookBrief {
  id: number;
  title: string;
  narrator: string;
  chapters: number;
  written: number;
  photos: number;
  words: number;
  cover: string | null;
  updated_at: string;
}

export interface ChapterBrief {
  id: number;
  title: string;
  has_raw: boolean;
  has_text: boolean;
  words: number;
  photos: number;
  ai_written: boolean;
  excerpt: string;
}

export interface PrintReq {
  id: number;
  size: string;
  size_text: string;
  copies: number;
  contact: string;
  phone: string;
  note: string;
  status: string;
  status_text: string;
  created_at: string;
}

export interface Book extends BookBrief {
  chapter_list: ChapterBrief[];
  prints: PrintReq[];
}

export interface MemoirPhoto {
  id: number;
  url: string;
  thumb: string;
  width: number;
  height: number;
  caption: string;
  source: string;
}

export interface Chapter extends ChapterBrief {
  book_id: number;
  book_title: string;
  raw: string;
  text: string;
  ai_footer: string;
  photo_list: MemoirPhoto[];
  updated_at: string;
}

export interface Preview extends BookBrief {
  pages: Chapter[];
}

export interface AlbumPhoto {
  id: number;
  thumb: string;
  width: number;
  height: number;
}

export const getMeta = () => api<Meta>(`${A}/meta`);
export const getBooks = () => api<{ items: BookBrief[] }>(`${A}/books`);
export const createBook = (title: string, narrator: string) =>
  api<Book>(`${A}/books`, { method: 'POST', json: { title, narrator } });
export const getBook = (id: string | number) => api<Book>(`${A}/books/${id}`);
export const editBook = (id: number, title: string, narrator: string) =>
  api<Book>(`${A}/books/${id}`, { method: 'PATCH', json: { title, narrator } });
export const deleteBook = (id: number) => api<void>(`${A}/books/${id}`, { method: 'DELETE' });
export const addChapter = (bookId: number, title: string) =>
  api<Chapter>(`${A}/books/${bookId}/chapters`, { method: 'POST', json: { title } });
export const getChapter = (id: string | number) => api<Chapter>(`${A}/chapters/${id}`);
export const editChapter = (id: number, body: { title?: string; text?: string; raw?: string }) =>
  api<Chapter>(`${A}/chapters/${id}`, { method: 'PATCH', json: body });
export const deleteChapter = (id: number) => api<void>(`${A}/chapters/${id}`, { method: 'DELETE' });
export const addNote = (id: number, text: string) =>
  api<Chapter>(`${A}/chapters/${id}/notes`, { method: 'POST', json: { text } });
export const writeChapter = (id: number) =>
  api<Chapter>(`${A}/chapters/${id}/write`, { method: 'POST', signal: AbortSignal.timeout(SLOW) });
export const addPhoto = (id: number, body: { file_id?: number; album_photo_id?: number; caption?: string }) =>
  api<Chapter>(`${A}/chapters/${id}/photos`, { method: 'POST', json: body, signal: AbortSignal.timeout(60_000) });
export const editCaption = (photoId: number, caption: string) =>
  api<Chapter>(`${A}/photos/${photoId}`, { method: 'PATCH', json: { caption } });
export const deletePhoto = (photoId: number) => api<Chapter>(`${A}/photos/${photoId}`, { method: 'DELETE' });
export const getPreview = (id: string | number) => api<Preview>(`${A}/books/${id}/preview`);
export const requestPrint = (
  id: number,
  body: { size: string; copies: number; contact: string; phone: string; note: string },
) => api<PrintReq>(`${A}/books/${id}/prints`, { method: 'POST', json: body });

/** 自家 AI 相册的照片（A 的相册接口，新的在前） */
export const getAlbumPhotos = (cursor: string | null) =>
  api<{ items: AlbumPhoto[]; next_cursor: string | null }>(
    `/api/album/photos?limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
  );

/** 传一段录音转文字（multipart 表单，api() 原样发 FormData，浏览器自己带边界） */
export function sendVoice(chapterId: number, audio: Blob, ext: string) {
  const body = new FormData();
  body.append('file', audio, `voice.${ext}`);
  return api<{ heard: string; chapter: Chapter }>(`${A}/chapters/${chapterId}/voice`, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(SLOW),
  });
}

/** 出错时给居民看的一句话：慢接口自己设的超时到了，浏览器报的是英文，换成中文 */
export function errText(e: unknown) {
  return e instanceof ApiError ? e.message : '等的时间太长了，请稍后再试';
}
