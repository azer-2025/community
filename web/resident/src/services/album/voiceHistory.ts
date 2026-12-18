import { useEffect, useState } from 'react';
import { kidsTokenStore, tokenStore, useResidentToken } from '../../api/client';
import { getResident } from '../bind/api';

export type VoiceMessage = { role: 'user' | 'assistant'; text: string; within?: number[] };
export type VoiceSession = { id: string; updatedAt: number; messages: VoiceMessage[] };
export const MAX_VOICE_SESSIONS = 20;
export const VOICE_SESSION_DELETED = 'hys-album-voice-session-deleted';
const MAX_MESSAGES = 40;
const MAX_TEXT = 500;
const ID = /^[a-f0-9]{32}$/;

export function newVoiceSessionId(): string {
  // getRandomValues also works when previewing the app over plain HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
}

// Verification is short-lived and in memory only. A stale callback must not write after
// the last owner unmounts or after another account takes over in this or another tab.
type Owner = { token: string; id: number };
const owners = new Set<Owner>();

/** undefined: verifying; null: not verified, so never open a shared/anonymous shelf. */
export function useVoiceOwner(): number | null | undefined {
  const token = useResidentToken();
  const [result, setResult] = useState<{ token: string; id: number | null }>();
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let owner: Owner | undefined;
    getResident(controller.signal)
      .then(({ id }) => {
        if (controller.signal.aborted) return;
        if (tokenStore.get() !== token || kidsTokenStore.get() || !Number.isSafeInteger(id) || id < 1) {
          setResult({ token, id: null });
          return;
        }
        owner = { token, id };
        owners.add(owner);
        setResult(owner);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ token, id: null });
      });
    return () => {
      controller.abort();
      if (owner) owners.delete(owner);
    };
  }, [token]);
  if (!token) return null;
  return result?.token === token ? result.id : undefined;
}

export function useVoiceResidentId(): number | null {
  return useVoiceOwner() ?? null;
}

function storageKey(id: number | null): string | null {
  if (!id || !Number.isSafeInteger(id) || id < 1) return null;
  try {
    const token = tokenStore.get();
    if (token && !kidsTokenStore.get()) {
      for (const owner of owners) {
        if (owner.id === id && owner.token === token) return `hys-album-voice:v1:${id}`;
      }
    }
  } catch {
    // Private browsing can deny storage access.
  }
  return null;
}

// Only accept plain transcript fields. Drop entire messages carrying links, encoded
// binary payloads or credentials instead of persisting a partial signed URL/token.
function transcript(input: unknown): VoiceMessage[] {
  if (!Array.isArray(input)) return [];
  const token = tokenStore.get();
  const messages: VoiceMessage[] = [];
  for (const item of input.slice(-MAX_MESSAGES)) {
    if (item?.role !== 'user' && item?.role !== 'assistant') continue;
    if (typeof item.text !== 'string') continue;
    const text = item.text.trim();
    if (
      !text ||
      text.length > 4_000 ||
      text.includes(token) ||
      /(?:\/\/|blob:|data:|www\.|[?&][^\s=]+=|%3[af]|%2f)/i.test(text)
    )
      continue;
    if (/(?:bearer\s|token\b|signature\b|authorization\b|api[_-]?key\b|[a-z\d+/_=-]{40,}|eyJ\S+\.\S+\.)/i.test(text))
      continue;
    const within: number[] | undefined =
      item.role === 'user' && Array.isArray(item.within)
        ? item.within
            .slice(0, 200)
            .filter((id: unknown) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
        : undefined;
    // A malformed scoped turn must never be replayed against the whole album.
    if (item.within !== undefined && !within?.length) continue;
    messages.push({
      role: item.role,
      ...(within ? { within } : {}),
      text: Array.from(text.slice(0, MAX_TEXT * 2))
        .slice(0, MAX_TEXT)
        .join(''),
    });
  }
  return messages;
}

function load(key: string): VoiceSession[] {
  const raw = localStorage.getItem(key);
  if (!raw || raw.length > 1_000_000) return [];
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list)) return [];
  const sessions: VoiceSession[] = [];
  for (const item of list.slice(0, MAX_VOICE_SESSIONS)) {
    if (typeof item?.id !== 'string' || !ID.test(item.id) || sessions.some((s) => s.id === item.id)) continue;
    const updatedAt = item.updatedAt;
    if (!Number.isSafeInteger(updatedAt) || updatedAt < 1 || updatedAt > 8_640_000_000_000_000) continue;
    const messages = transcript(item.messages);
    if (messages.some((m) => m.role === 'user')) sessions.push({ id: item.id, updatedAt, messages });
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function readVoiceSessions(residentId: number | null): VoiceSession[] {
  const key = storageKey(residentId);
  try {
    return key ? load(key) : [];
  } catch {
    return [];
  }
}

export function saveVoiceSession(residentId: number | null, id: string, messages: VoiceMessage[]): boolean {
  const key = storageKey(residentId);
  if (!key || typeof id !== 'string' || !ID.test(id)) return false;
  try {
    const safe = transcript(messages);
    if (!safe.some((m) => m.role === 'user')) return false;
    const others = load(key).filter((s) => s.id !== id);
    const next = [{ id, updatedAt: Date.now(), messages: safe }, ...others].slice(0, MAX_VOICE_SESSIONS);
    localStorage.setItem(key, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export function deleteVoiceSession(residentId: number | null, id: string): boolean {
  const key = storageKey(residentId);
  if (!key || !ID.test(id)) return false;
  try {
    const sessions = load(key);
    const others = sessions.filter((s) => s.id !== id);
    if (others.length === sessions.length) return false;
    if (others.length) localStorage.setItem(key, JSON.stringify(others));
    else localStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent(VOICE_SESSION_DELETED, { detail: { residentId, sessionId: id } }));
    return true;
  } catch {
    return false;
  }
}
