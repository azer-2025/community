import { CircleCheck, FileSpreadsheet } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { api } from '../api/client';
import { useToast } from './Toast';

/**
 * 「上传 → 预览核对 → 导入结果」三步导入的公共部分（房屋居民、政策库）。
 * 约定后端两个接口：`POST {url}/preview` 只检查不写库，返回 digest；`POST {url}` 带上 digest 才写入。
 * fields 是和文件一起提交的表单字段（如账单导入的费用类型、到期日），预览和确认带同样的值。
 */
export function useImportFlow<P extends { digest: string }, R>(
  url: string,
  onImported: () => void,
  fields: Record<string, string> = {},
) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<P | null>(null);
  const [result, setResult] = useState<R | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async <T,>(path: string, body: FormData, done: (data: T) => void) => {
    setBusy(true);
    try {
      done(await api<T>(path, { method: 'POST', body }));
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const form = (f: File) => {
    const body = new FormData();
    body.append('file', f);
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return body;
  };

  const check = (f: File) => {
    const body = form(f);
    return send<P>(`${url}/preview`, body, (p) => {
      setFile(f);
      setPreview(p);
    });
  };

  const confirm = () => {
    if (!file || !preview) return;
    const body = form(file);
    body.append('digest', preview.digest);
    return send<R>(url, body, (r) => {
      setResult(r);
      onImported();
    });
  };

  const restart = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
  };

  return { preview, result, busy, check, confirm, restart, step: result ? 3 : preview ? 2 : 1 };
}

export function ImportSteps({ step }: { step: number }) {
  return (
    <ol className="imp-steps">
      {['上传文件', '预览核对', '导入结果'].map((label, i) => (
        <li key={label} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}>
          <b>{i + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** 拖入或点选文件；右边放填写要点（children）。 */
export function FileDrop({
  busy,
  accept,
  hint,
  onPick,
  children,
}: {
  busy: boolean;
  accept: string;
  hint: string;
  onPick: (f: File) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="imp-pick">
      <button
        type="button"
        className={`imp-drop${over ? ' over' : ''}`}
        disabled={busy}
        onClick={() => ref.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) onPick(f);
        }}
      >
        <span className="imp-drop-ic">
          {busy ? <span className="spinner" /> : <FileSpreadsheet size={26} strokeWidth={1.8} />}
        </span>
        <strong>{busy ? '正在检查…' : '把填好的模板拖到这里，或点击选择文件'}</strong>
        <small>{hint}</small>
      </button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
      <div className="card imp-tips">
        <h3>填写要点</h3>
        {children}
      </div>
    </div>
  );
}

/** 贴在页面底部的操作条：左边一句说明，右边按钮。 */
export function ActionBar({ note, children }: { note: ReactNode; children: ReactNode }) {
  return (
    <div className="action-bar">
      <p>{note}</p>
      {children}
    </div>
  );
}

export function ImportDone({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="card imp-done">
      <CircleCheck size={40} strokeWidth={1.6} />
      <div>
        <h2>导入完成</h2>
        <p>{children}</p>
      </div>
      <div className="imp-done-act">{actions}</div>
    </div>
  );
}
