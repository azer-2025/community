import { ApiError, api } from '../../api/client';

const BASE = '/api/study';

export interface Child {
  id: number;
  nickname: string;
  grade: string;
  daily_minutes: number;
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

// 家长（居民令牌）
export const getChildren = () => api<ChildrenPage>(`${BASE}/children`);
export const createChild = (c: Omit<Child, 'id'> & { consent: boolean }) =>
  api<Child>(`${BASE}/children`, { method: 'POST', json: c });
export const startKidsMode = (id: number) =>
  api<{ token: string; child: Child }>(`${BASE}/children/${id}/kids-mode`, { method: 'POST' });

// 孩子（儿童令牌）
export const kidsMe = () => api<Child & { photo_max_mb: number }>(`${BASE}/kids/me`);
/** 退出儿童模式：先给开启的家长发验证码（开发模式下 dev_code 就是验证码，D-114），再带验证码退出。 */
export const exitCode = () => api<{ phone: string; dev_code?: string }>(`${BASE}/kids/exit-code`, { method: 'POST' });
export const exitKidsMode = (code: string) => api(`${BASE}/kids/exit`, { method: 'POST', json: { code } });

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
