import { api } from '../../api/client';
import { directUpload } from '../../kids/api';

const BASE = '/api/essay';

export interface Review {
  id: number;
  title: string;
  grade: string;
  source: 'photo' | 'text';
  status: 'queued' | 'running' | 'done' | 'failed';
  score: number | null;
  band: string;
  error: string;
  size: number;
  created_at: string;
  done_at: string | null;
  text?: string;
  overall?: string;
  paragraphs?: { text: string; good: string; problem: string; suggest: string }[];
  typos?: { kind: '错别字' | '病句'; wrong: string; right: string; why: string }[];
  saved_corrections?: number[];
  model_essay?: string;
  model_label?: string;
  ai_label?: string;
}

export interface Home {
  nickname: string;
  grade: string;
  grades: string[];
  reviews: Review[];
  limits: { pages: number; photo_mb: number; text_min: number; text_max: number; title_max: number };
  bands: Record<string, number>;
}

// 孩子（儿童令牌）
export const kidsHome = () => api<Home>(`${BASE}/kids/home`);
export const getReview = (id: number) => api<Review>(`${BASE}/kids/essays/${id}`);
export const retryReview = (id: number) => api<Review>(`${BASE}/kids/essays/${id}/retry`, { method: 'POST' });
export const submitEssay = (body: { title: string; grade: string; text: string; source: 'photo' | 'text' }) =>
  api<Review>(`${BASE}/kids/essays`, { method: 'POST', json: body });

export interface EssayCorrection {
  id: number;
  review_id: number;
  title: string;
  kind: '错别字' | '病句';
  wrong: string;
  right: string;
  why: string;
  reviewed_at: string | null;
}

export const saveCorrection = (reviewId: number, index: number) =>
  api<EssayCorrection>(`${BASE}/kids/essays/${reviewId}/corrections/${index}`, { method: 'PUT' });

export const markCorrectionReviewed = (id: number) =>
  api<EssayCorrection>(`${BASE}/kids/corrections/${id}/reviewed`, { method: 'PUT' });

export const essayCorrections = (childId?: number, before?: number) => {
  const scope = childId === undefined ? 'kids' : `children/${childId}`;
  return api<{ items: EssayCorrection[]; next: number | null }>(
    `${BASE}/${scope}/corrections${before === undefined ? '' : `?before=${before}`}`,
  );
};

/** 几页作文照片：一页页直传，再一起认字（每页几秒）。 */
export async function readPages(pages: Blob[]) {
  const ids: number[] = [];
  for (const [i, p] of pages.entries()) ids.push(await directUpload(`${BASE}/kids/uploads`, p, `page${i + 1}.jpg`));
  return api<{ text: string; pages: number }>(`${BASE}/kids/ocr`, {
    method: 'POST',
    json: { file_ids: ids },
    signal: AbortSignal.timeout(120_000),
  });
}

// 家长（居民令牌）
export const childReviews = (childId: number) =>
  api<{ child: { id: number; nickname: string; grade: string }; reviews: Review[] }>(
    `${BASE}/children/${childId}/essays`,
  );
export const childReview = (childId: number, id: number) => api<Review>(`${BASE}/children/${childId}/essays/${id}`);
