import { api } from '../../api/client';

const BASE = '/api/speaking';

export interface Scene {
  id: number;
  level: string;
  title: string;
  title_en: string;
  role: string;
  goal: string;
  words: string[];
  times?: number;
  best?: number | null;
}

export interface Turn {
  id: number;
  role: 'ai' | 'child';
  text: string;
  text_zh: string;
  /** ai 句：孩子下一句可以这样说 */
  sample: string;
  /** child 句：拿来对照的期望句 */
  expected: string;
  via: 'voice' | 'text';
  /** child 句：期望句逐词有没有说出来 */
  words: { w: string; ok: boolean }[];
  errors: { wrong: string; right: string; why: string }[];
  better: string;
  score: number | null;
  blocked: boolean;
  at: string;
}

export interface Practice {
  id: number;
  scene: Scene;
  level: string;
  status: 'going' | 'done';
  score: number | null;
  band: string;
  said: number;
  voice_available?: boolean;
  created_at: string;
  finished_at: string | null;
  turns?: Turn[];
}

export interface Home {
  nickname: string;
  grade: string;
  level: string;
  levels: string[];
  scenes: Scene[];
  recent: Practice[];
  limits: { audio_seconds: number; audio_mb: number; text_max: number };
  bands: Record<string, number>;
  voice_available?: boolean;
}

// 孩子（儿童令牌）
export const kidsHome = (level = '') => api<Home>(`${BASE}/kids/home?level=${encodeURIComponent(level)}`);
export const startPractice = (sceneId: number) =>
  api<Practice>(`${BASE}/kids/practices`, { method: 'POST', json: { scene_id: sceneId } });
export const getPractice = (id: number) => api<Practice>(`${BASE}/kids/practices/${id}`);
export const finishPractice = (id: number) => api<Practice>(`${BASE}/kids/practices/${id}/finish`, { method: 'POST' });

// Single request: no recording is saved to the resident upload bucket.
export function say(id: number, input: { audio: Blob } | { text: string }) {
  const path = `${BASE}/kids/practices/${id}/say`;
  const signal = AbortSignal.timeout(120_000);
  if ('audio' in input) {
    const body = new FormData();
    body.append('audio', input.audio, 'say.wav');
    return api<{ turns: Turn[]; praise: string }>(`${path}-audio`, { method: 'POST', body, signal });
  }
  return api<{ turns: Turn[]; praise: string }>(path, { method: 'POST', json: input, signal });
}

// 家长（居民令牌）
export const childPractices = (childId: number) =>
  api<{
    child: { id: number; nickname: string; grade: string };
    count: number;
    avg: number | null;
    practices: Practice[];
  }>(`${BASE}/children/${childId}/practices`);
export const childPractice = (childId: number, id: number) =>
  api<Practice>(`${BASE}/children/${childId}/practices/${id}`);
