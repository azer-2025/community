// 办公助手 · 会议录音（接口见 backend/app/routers/office.py）
import { api } from '../../api/client';

export type Status = 'uploading' | 'transcoding' | 'transcribing' | 'done' | 'failed';

export interface Meeting {
  id: number;
  title: string;
  status: Status;
  status_text: string;
  error: string;
  filename: string;
  size: number;
  speakers: number | null;
  seconds: number | null;
  /** 1 小时 02 分、12 分 05 秒 */
  duration: string;
  created_at: string;
  done_at: string | null;
}

export interface Paragraph {
  speaker_id: number | null;
  /** 说话人 1；没区分出说话人时为空 */
  speaker: string;
  /** 00:03:12 */
  start: string;
  begin_ms: number;
  end_ms: number;
  text: string;
}

export interface MeetingDetail extends Meeting {
  /** 转码后音频的临时链接 */
  audio: string | null;
  paragraphs: Paragraph[];
  speaker_count: number;
}

export interface OfficeConfig {
  /** 扩展名 → 中文名，如 .m4a → M4A */
  types: Record<string, string>;
  file_max_mb: number;
  max_hours: number;
  part_size: number;
  parallel: number;
  speakers: [number, number];
  title_max: number;
}

/** 分片上传计划：已传的片号、没传的片号 → 上传链接 */
export interface UploadPlan {
  part_size: number;
  done: number[];
  links: Record<string, string>;
}

export const WORKING: Status[] = ['transcoding', 'transcribing'];

export const getConfig = () => api<OfficeConfig>('/api/office/config');
export const listMeetings = () => api<Meeting[]>('/api/office/meetings');
export const getMeeting = (id: number) => api<MeetingDetail>(`/api/office/meetings/${id}`);
export const createMeeting = (json: { filename: string; size: number; title: string; speakers: number | null }) =>
  api<{ meeting: Meeting; upload: UploadPlan }>('/api/office/meetings', { method: 'POST', json });
export const uploadPlan = (id: number) => api<UploadPlan>(`/api/office/meetings/${id}/upload`);
export const finishUpload = (id: number) => api<Meeting>(`/api/office/meetings/${id}/uploaded`, { method: 'POST' });
export const retryMeeting = (id: number) => api<Meeting>(`/api/office/meetings/${id}/retry`, { method: 'POST' });
