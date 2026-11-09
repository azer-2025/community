// 企业知识库 · 文档（接口见 backend/app/routers/enterprise_kb.py）
import { api } from '../../api/client';
import type { Role } from '../../api/enterprise';

export type Status = 'parsing' | 'ready' | 'failed';

export interface KbDocument {
  id: number;
  title: string;
  filename: string;
  /** PDF、Word（docx）、Excel（xlsx）、文本（txt） */
  format: string;
  size: number;
  roles: Role[];
  department_ids: number[];
  /** 全企业 / 研发部、产品部 / 管理员 / 研发部的成员 */
  scope: string;
  status: Status;
  status_text: string;
  error: string;
  chars: number | null;
  /** PDF 页数、Excel 工作表数 */
  pages: number | null;
  uploader: string;
  created_at: string;
  parsed_at: string | null;
}

export interface KbDetail extends KbDocument {
  /** 解析出的文字：# 开头是标题，「第 N 页」是 PDF 的页码行 */
  text: string;
  /** 原件的临时下载链接，10 分钟有效 */
  url: string;
}

export interface KbConfig {
  /** 扩展名 → 中文名，如 .docx → Word（docx） */
  types: Record<string, string>;
  file_max_mb: number;
  title_max: number;
  roles: Record<Role, string>;
}

export interface Scope {
  department_ids: number[];
  roles: Role[];
}

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

const BASE = '/api/enterprise/kb';

export const getConfig = () => api<KbConfig>(`${BASE}/config`);
export const listDocuments = () => api<KbDocument[]>(`${BASE}/documents`);
export const getDocument = (id: number) => api<KbDetail>(`${BASE}/documents/${id}`);
export const updateDocument = (id: number, json: Partial<Scope> & { title?: string }) =>
  api<KbDocument>(`${BASE}/documents/${id}`, { method: 'PATCH', json });
export const deleteDocument = (id: number) => api(`${BASE}/documents/${id}`, { method: 'DELETE' });
export const retryDocument = (id: number) => api<KbDocument>(`${BASE}/documents/${id}/retry`, { method: 'POST' });

/** 把表单直传到存储（docs/storage.md「前端直传」第 2 步），带上传进度。 */
function post(form: UploadForm, file: File, onProgress: (sent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
    body.append('file', file); // 文件必须放最后
    const xhr = new XMLHttpRequest();
    xhr.open('POST', form.url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status < 300 ? resolve() : reject(new Error(`文件没传上去（存储返回 ${xhr.status}），请重试`));
    xhr.onerror = () => reject(new Error('网络断了，文件没传上去，请重试'));
    xhr.send(body);
  });
}

/** 上传一份文档：申请表单 → 直传 → 登记（登记后中台开始解析）。 */
export async function uploadDocument(
  file: File,
  meta: Scope & { title: string },
  onProgress: (sent: number) => void,
): Promise<KbDocument> {
  const form = await api<UploadForm>(`${BASE}/uploads`, {
    method: 'POST',
    json: { filename: file.name, size: file.size },
  });
  await post(form, file, onProgress);
  return api<KbDocument>(`${BASE}/documents`, { method: 'POST', json: { file_id: form.id, ...meta } });
}
