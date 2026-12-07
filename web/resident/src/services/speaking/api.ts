import { api } from '../../api/client';
import { directUpload } from '../../kids/api';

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
}

// 孩子（儿童令牌）
export const kidsHome = (level = '') => api<Home>(`${BASE}/kids/home?level=${encodeURIComponent(level)}`);
export const startPractice = (sceneId: number) =>
  api<Practice>(`${BASE}/kids/practices`, { method: 'POST', json: { scene_id: sceneId } });
export const getPractice = (id: number) => api<Practice>(`${BASE}/kids/practices/${id}`);
export const finishPractice = (id: number) => api<Practice>(`${BASE}/kids/practices/${id}/finish`, { method: 'POST' });

export const uploadSpeech = (audio: Blob) => directUpload(`${BASE}/kids/uploads`, audio, 'say.wav');

/** 说一句：提交已直传的录音，或者直接提交文字。 */
export function say(id: number, input: { file_id: number } | { text: string }) {
  return api<{ turns: Turn[]; praise: string }>(`${BASE}/kids/practices/${id}/say`, {
    method: 'POST',
    json: input,
    signal: AbortSignal.timeout(120_000),
  });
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
