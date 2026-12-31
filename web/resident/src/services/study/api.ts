import { ApiError, api } from '../../api/client';

const BASE = '/api/study';

export interface Child {
  id: number;
  nickname: string;
  grade: string;
  daily_minutes: number;
  /** 家长设的可用时段，北京时间 HH:MM */
  window?: [string, string];
}

export interface ChildrenPage {
  children: Child[];
  grades: string[];
  nickname_max: number;
  minutes: { default: number; min: number; max: number; step: number };
}

export interface Question {
  id: number;
  question: string;
  /** 图形描述，没有图是空字符串 */
  figure: string;
}

export interface Turn {
  id: number;
  role: 'child' | 'buddy';
  content: string;
  at: string;
}

/** 讲过的一道题（不含答案：答案只在后端给输出检查用，D-232） */
export interface StudyQ extends Question {
  source: 'photo' | 'text' | 'similar' | 'recheck';
  recheck_due?: boolean;
  recheck_state?: 'passed' | 'try_again' | 'pending';
  from_id: number | null;
  subject: string;
  knowledge: string;
  hint: string;
  solved: boolean;
  has_photo: boolean;
  turn_count: number;
  created_at: string;
  updated_at: string;
  turns?: Turn[];
  photo_url?: string | null;
}

/** 今天的时长：页面在前台每 30 秒报一次（B3-52） */
export interface KidsStatus {
  used_seconds: number;
  limit_seconds: number;
  left_seconds: number;
  locked: boolean;
  reason: 'time_up' | 'quiet' | 'window' | null;
  message: string;
  rest: boolean;
  beat_seconds: number;
  window: [string, string];
  night_open: boolean;
}

export interface WrongGroup {
  knowledge: string;
  subject: string;
  count: number;
  solved: number;
  questions: StudyQ[];
}

export interface Explain {
  id: number;
  topic: string;
  content: string;
  at: string;
}

export interface WeekData {
  week_start: string;
  week_end: string;
  minutes: number[];
  total_minutes: number;
  days_used: number;
  questions: number;
  solved: number;
  subjects: Record<string, number>;
  weak: string[];
  explained: string[];
  blocked: number;
}

export interface Report {
  id: number;
  week_start: string;
  data: WeekData;
  created_at: string;
}

export interface Overview {
  child: Child;
  today: KidsStatus;
  extra_minutes: number;
  days: { day: string; minutes: number }[];
  questions: StudyQ[];
  wrong: Omit<WrongGroup, 'questions'>[];
  blocks: { count: number; recent: string[] };
  explains: { topic: string; at: string }[];
  reports: Report[];
  settings: {
    minutes: { min: number; max: number; step: number };
    window_step: number;
    quiet: [string, string];
    extra_choices: number[];
    extra_max: number;
  };
}

// 家长（居民令牌）
export const getChildren = () => api<ChildrenPage>(`${BASE}/children`);
export const createChild = (c: Omit<Child, 'id'> & { consent: boolean }) =>
  api<Child>(`${BASE}/children`, { method: 'POST', json: c });
export const startKidsMode = (id: number, pin?: string) =>
  api<{ token: string; child: Child }>(`${BASE}/children/${id}/kids-mode`, {
    method: 'POST',
    json: pin ? { pin } : {},
  });

/** 家长查看（B4-44）、控制（B4-45）、周报（B5-45） */
export const getOverview = (id: number) => api<Overview>(`${BASE}/children/${id}/overview`);
export const parentQuestion = (id: number, qid: number) => api<StudyQ>(`${BASE}/children/${id}/questions/${qid}`);
export const parentReport = (id: number, rid: number) =>
  api<Report & { child: Child }>(`${BASE}/children/${id}/reports/${rid}`);
export const settingsCode = (id: number) =>
  api<{ phone: string; dev_code?: string }>(`${BASE}/children/${id}/settings-code`, { method: 'POST' });
export const saveSettings = (
  id: number,
  body: { code: string; daily_minutes: number; window_start: string; window_end: string },
) => api<Child>(`${BASE}/children/${id}/settings`, { method: 'PUT', json: body });
export const openToday = (id: number, body: { code: string; extra_minutes: number; night_open: boolean }) =>
  api<KidsStatus>(`${BASE}/children/${id}/today`, { method: 'POST', json: body });

// 孩子（儿童令牌）
export const kidsStatus = () => api<KidsStatus>(`${BASE}/kids/status`);
export const kidsBeat = () => api<KidsStatus>(`${BASE}/kids/beat`, { method: 'POST' });
export const myQuestions = () => api<StudyQ[]>(`${BASE}/kids/questions`);
export const getQuestion = (id: number) => api<StudyQ>(`${BASE}/kids/questions/${id}`);
export const askText = (question: string) =>
  api<StudyQ>(`${BASE}/kids/questions/text`, { method: 'POST', json: { question } });
/** 讲题的一句：text 空 = 开始讲（成长伙伴先开口）。要几秒。 */
export const chat = (id: number, text = '') =>
  api<{ turns: Turn[]; solved: boolean }>(`${BASE}/kids/questions/${id}/chat`, {
    method: 'POST',
    json: { text },
    signal: AbortSignal.timeout(90_000),
  });
export const markMastered = (id: number) => api<StudyQ>(`${BASE}/kids/questions/${id}/mastered`, { method: 'POST' });
export const similar = (id: number) =>
  api<StudyQ[]>(`${BASE}/kids/questions/${id}/similar`, { method: 'POST', signal: AbortSignal.timeout(90_000) });
export const startRecheck = (id: number) =>
  api<StudyQ & { submitted: boolean }>(`${BASE}/kids/questions/${id}/recheck`, {
    method: 'POST',
    signal: AbortSignal.timeout(90_000),
  });
export const answerRecheck = (id: number, answer: string) =>
  api<{ passed: boolean }>(`${BASE}/kids/questions/${id}/recheck-answer`, { method: 'POST', json: { answer } });
export const wrongBook = () => api<WrongGroup[]>(`${BASE}/kids/wrong`);
export const explainPage = () => api<{ suggest: string[]; mine: string[]; history: Explain[] }>(`${BASE}/kids/explain`);
export const explain = (topic: string) =>
  api<Explain>(`${BASE}/kids/explain`, { method: 'POST', json: { topic }, signal: AbortSignal.timeout(90_000) });
export const kidsMe = () => api<Child & { photo_max_mb: number }>(`${BASE}/kids/me`);
/** 退出儿童模式：先给开启的家长发验证码（开发模式下 dev_code 就是验证码，D-114），再带验证码退出。 */
export const exitCode = () => api<{ phone: string; dev_code?: string }>(`${BASE}/kids/exit-code`, { method: 'POST' });
export const exitKidsMode = (pin: string) => api(`${BASE}/kids/exit`, { method: 'POST', json: { pin, code: pin } });

/** 拍的题：申请直传 → 传进对象存储 → 认题（要几秒到十几秒）。 */
export async function recognize(photo: Blob) {
  const form = await api<{ id: number; url: string; fields: Record<string, string> }>(`${BASE}/kids/uploads`, {
    method: 'POST',
    json: { filename: 'question.jpg', content_type: photo.type, size: photo.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', photo, 'question.jpg');
  let res: Response;
  try {
    res = await fetch(form.url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new ApiError(0, '网络断了，照片没传上去，再试一次吧');
  }
  if (!res.ok) throw new ApiError(res.status, '照片没传上去，再试一次吧');
  return api<Question>(`${BASE}/kids/questions`, {
    method: 'POST',
    json: { file_id: form.id },
    signal: AbortSignal.timeout(60_000),
  });
}
