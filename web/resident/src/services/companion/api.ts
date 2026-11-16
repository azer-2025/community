import { api } from '../../api/client';

/** 老人陪伴接口（backend/app/routers/companion.py）。 */

export const BASE = '/s/companion';
const slow = () => ({ signal: AbortSignal.timeout(60_000) });

export type Mood = 'happy' | 'calm' | 'low' | 'lonely';

export interface Home {
  name: string;
  unplayed: number;
  last_mood: Mood | '';
  last_mood_name: string;
  elders: { id: number; name: string; kind: 'household' | 'authorized' }[];
  moods: Record<Mood, string>;
  voice_seconds_max: number;
}

export interface Turn {
  id: number;
  role: 'elder' | 'ai';
  text: string;
  source: 'text' | 'voice';
  mood: Mood | '';
  mood_name: string;
  label: string;
  created_at: string;
}

export interface Paper {
  day: string;
  text: string;
  label: string;
}

export interface Opera {
  id: number;
  title: string;
  genre: string;
  intro: string;
  link: string;
}

export interface Message {
  id: number;
  from: { id: number; name: string };
  elder: { id: number; name: string } | null;
  text: string;
  voice: boolean;
  audio_url: string | null;
  seconds: number;
  played: boolean;
  played_at: string | null;
  created_at: string;
}

export interface Report {
  elder: { id: number; name: string };
  days: { day: string; moods: Record<Mood, number>; talks: number }[];
  total: Record<Mood, number>;
  talks: number;
  low_share: number;
  alerts: number;
  moods: Record<Mood, string>;
}

export const getHome = () => api<Home>('/api/companion/home');
export const getTurns = () => api<Turn[]>('/api/companion/turns');
export const chat = (text: string, source: 'text' | 'voice') =>
  api<{ turns: Turn[]; family_told: number }>('/api/companion/chat', {
    method: 'POST',
    json: { text, source },
    ...slow(),
  });

function audioForm(blob: Blob) {
  const fd = new FormData();
  const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  fd.append('file', blob, `voice.${ext}`);
  return fd;
}

export const recognize = (blob: Blob) =>
  api<{ text: string }>('/api/companion/asr', { method: 'POST', body: audioForm(blob), ...slow() });

export const getPaper = () => api<Paper>('/api/companion/paper', { method: 'POST', ...slow() });
export const getOperas = () => api<Opera[]>('/api/companion/operas');
export const getMessages = () => api<Message[]>('/api/companion/messages');
export const markPlayed = (id: number) => api<Message>(`/api/companion/messages/${id}/played`, { method: 'POST' });
export const getReport = (elderId: number) => api<Report>(`/api/companion/report?elder_id=${elderId}`);
export const getSent = (elderId: number) => api<Message[]>(`/api/companion/sent?elder_id=${elderId}`);

export function leaveMessage(elderId: number, text: string, voice?: { blob: Blob; seconds: number }) {
  const fd = voice ? audioForm(voice.blob) : new FormData();
  fd.append('elder_id', String(elderId));
  fd.append('text', text);
  if (voice) fd.append('seconds', String(Math.round(voice.seconds)));
  return api<Message>('/api/companion/messages', { method: 'POST', body: fd, ...slow() });
}

export const MOOD_TONE: Record<Mood, string> = {
  happy: '#2f9e44',
  calm: '#3370ff',
  low: '#e8833a',
  lonely: '#c2255c',
};

export function timeText(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}
