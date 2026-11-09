import {
  Download,
  FileSpreadsheet,
  FileText,
  FileType2,
  type LucideIcon,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client';
import type { Department, Role } from '../../api/enterprise';
import {
  Badge,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  type Tone,
  useClosing,
  useLoad,
  useToast,
} from '../../components';
import { fileSize, fmtTime } from '../../format';
import { useSession } from '../../session';
import {
  deleteDocument,
  getConfig,
  getDocument,
  type KbConfig,
  type KbDocument,
  listDocuments,
  retryDocument,
  type Scope,
  type Status,
  updateDocument,
  uploadDocument,
} from './api';
import './kb.css';

const TONE: Record<Status, Tone> = { parsing: 'orange', ready: 'green', failed: 'red' };
const POLL_MS = 3000;

/** 按扩展名给图标和颜色：Word 蓝、Excel 绿、PDF 红、文本灰 */
const FORMAT: Record<string, { icon: LucideIcon; color: string }> = {
  docx: { icon: FileText, color: '#2b6fd6' },
  xlsx: { icon: FileSpreadsheet, color: '#1d8a3a' },
  pdf: { icon: FileType2, color: '#d6453d' },
  txt: { icon: FileText, color: '#86868b' },
};
const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

function FileIcon({ name, size = 18 }: { name: string; size?: number }) {
  const f = FORMAT[extOf(name)] ?? FORMAT.txt;
  const Icon = f.icon;
  return (
    <span className="kb-ic" style={{ color: f.color, background: `${f.color}14` }}>
      <Icon size={size} />
    </span>
  );
}

/** 「1.2 万字 · 12 页」 */
function sizeText(d: KbDocument) {
  if (d.chars === null) return '';
  const chars = d.chars >= 10000 ? `${(d.chars / 10000).toFixed(1)} 万字` : `${d.chars} 字`;
  const unit = extOf(d.filename) === 'xlsx' ? '个工作表' : '页';
  return d.pages ? `${chars} · ${d.pages} ${unit}` : chars;
}

type Filter = 'all' | Status;

/** 企业知识库 · 文档（A2-42～A2-44）：管理员上传制度、手册、表格，限定谁能看；自动解析成文字。 */
export default function KbPage() {
  const { me } = useSession();
  const admin = me.member.role === 'admin';
  const [config, , configError] = useLoad(getConfig);
  const [depts] = useLoad(() => (admin ? api<Department[]>('/api/enterprise/departments') : Promise.resolve([])));
  const [docs, setDocs] = useState<KbDocument[] | null>(null);
  const [listError, setListError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [editing, setEditing] = useState<KbDocument | null>(null);
  const [removing, setRemoving] = useState<KbDocument | null>(null);

  const reload = useCallback(
    () =>
      listDocuments().then(
        (list) => {
          setDocs(list);
          setListError('');
        },
        (e: Error) => setListError(e.message),
      ),
    [],
  );
  useEffect(() => {
    reload();
  }, [reload]);

  // 有文档在解析时每 3 秒刷新一次
  const parsing = (docs ?? []).some((d) => d.status === 'parsing');
  useEffect(() => {
    if (!parsing) return;
    const t = setInterval(reload, POLL_MS);
    return () => clearInterval(t);
  }, [parsing, reload]);

  const count = (s: Status) => (docs ?? []).filter((d) => d.status === s).length;
  const q = query.trim().toLowerCase();
  const shown = (docs ?? []).filter(
    (d) =>
      (filter === 'all' || d.status === filter) &&
      (!q || d.title.toLowerCase().includes(q) || d.filename.toLowerCase().includes(q)),
  );

  return (
    <div className="page kb-page">
      <PageHead
        title="企业知识库"
        sub={
          admin
            ? '上传公司的制度、手册、表格，自动解析成文字；每份文档可以限定哪些部门、角色能看到'
            : '公司上传的制度、手册、表格里，对你可见的文档'
        }
        actions={
          admin && (
            <button className="btn primary" onClick={() => setUploading(true)} disabled={!config}>
              <Upload size={16} />
              上传文档
            </button>
          )
        }
      />
      <div className="toolbar">
        <div className="chips">
          <button className={`chip${filter === 'all' ? ' on' : ''}`} onClick={() => setFilter('all')}>
            全部 <span>{docs?.length ?? 0}</span>
          </button>
          {(['parsing', 'failed'] as const).map(
            (s) =>
              count(s) > 0 && (
                <button key={s} className={`chip${filter === s ? ' on' : ''}`} onClick={() => setFilter(s)}>
                  {s === 'parsing' ? '解析中' : '解析失败'} <span>{count(s)}</span>
                </button>
              ),
          )}
        </div>
        <span className="grow" />
        <label className="search">
          <Search size={15} />
          <input placeholder="搜标题、文件名" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="card">
        {listError ? (
          <Empty>{listError}</Empty>
        ) : !docs ? (
          <Loading />
        ) : !docs.length ? (
          admin && config ? (
            <EmptyDrop config={config} onClick={() => setUploading(true)} />
          ) : (
            <Empty>还没有对你可见的文档</Empty>
          )
        ) : !shown.length ? (
          <Empty>没有符合条件的文档</Empty>
        ) : (
          <table className="table kb-table">
            <thead>
              <tr>
                <th>文档</th>
                <th>可见范围</th>
                <th>状态</th>
                <th>上传</th>
                {admin && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => setViewing(d.id)}>
                  <td>
                    <div className="kb-doc">
                      <FileIcon name={d.filename} />
                      <div>
                        <strong>{d.title}</strong>
                        <small>
                          {d.format} · {fileSize(d.size)}
                          {d.title !== d.filename.replace(/\.[^.]+$/, '') && ` · ${d.filename}`}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={d.scope === '全企业' ? 'muted' : 'kb-scope'}>{d.scope}</span>
                  </td>
                  <td>
                    <div className="kb-status">
                      <Badge tone={TONE[d.status]} dot>
                        {d.status === 'parsing' && <span className="spinner kb-spin" />}
                        {d.status_text}
                      </Badge>
                      {d.status === 'ready' && <small>{sizeText(d)}</small>}
                      {d.status === 'failed' && <small className="red">{d.error}</small>}
                    </div>
                  </td>
                  <td className="nowrap">
                    {d.uploader}
                    <small className="kb-when">{fmtTime(d.created_at)}</small>
                  </td>
                  {admin && (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: 只是挡住冒泡，不让点按钮时打开详情
                    <td className="r nowrap" onClick={(e) => e.stopPropagation()}>
                      {d.status === 'failed' && (
                        <button
                          className="icon-btn"
                          title="重新解析"
                          aria-label={`重新解析 ${d.title}`}
                          onClick={() => retryDocument(d.id).then(reload)}
                        >
                          <RotateCcw size={15} />
                        </button>
                      )}
                      <button
                        className="icon-btn"
                        title="标题与可见范围"
                        aria-label={`修改 ${d.title}`}
                        onClick={() => setEditing(d)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-btn"
                        title="删除"
                        aria-label={`删除 ${d.title}`}
                        onClick={() => setRemoving(d)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {configError && <p className="red small">{configError}</p>}
      <Presence>
        {uploading && config && (
          <UploadDialog config={config} depts={depts ?? []} onClose={() => setUploading(false)} onUploaded={reload} />
        )}
      </Presence>
      <Presence>
        {viewing !== null && (
          <DetailDrawer key={viewing} id={viewing} admin={admin} onClose={() => setViewing(null)} onChanged={reload} />
        )}
      </Presence>
      <Presence>
        {editing && config && (
          <EditDialog
            doc={editing}
            config={config}
            depts={depts ?? []}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {removing && (
          <DeleteDialog
            doc={removing}
            onClose={() => setRemoving(null)}
            onDeleted={() => {
              setRemoving(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function rulesText(config: KbConfig) {
  return `${Object.values(config.types).join('、')}，单个不超过 ${config.file_max_mb} MB`;
}

function EmptyDrop({ config, onClick }: { config: KbConfig; onClick: () => void }) {
  return (
    <button className="imp-drop kb-empty" onClick={onClick}>
      <span className="imp-drop-ic">
        <Upload size={26} />
      </span>
      <strong>上传第一份文档</strong>
      <small>{rulesText(config)}。员工手册、报销制度、产品价目表都可以</small>
    </button>
  );
}

/** 可见范围：部门、角色各一排可多选的标签，都不选 = 不限。 */
function ScopePicker({
  value,
  onChange,
  depts,
  roles,
}: {
  value: Scope;
  onChange: (v: Scope) => void;
  depts: Department[];
  roles: Record<Role, string>;
}) {
  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  return (
    <div className="kb-scope-pick">
      <Field
        label="可见部门"
        hint={depts.length ? '不选 = 所有部门（含没分部门的人）' : '还没有部门，在「成员与部门」里建'}
      >
        <div className="chips">
          <button
            type="button"
            className={`chip${value.department_ids.length ? '' : ' on'}`}
            onClick={() => onChange({ ...value, department_ids: [] })}
          >
            不限
          </button>
          {depts.map((d) => (
            <button
              type="button"
              key={d.id}
              className={`chip${value.department_ids.includes(d.id) ? ' on' : ''}`}
              onClick={() => onChange({ ...value, department_ids: toggle(value.department_ids, d.id) })}
            >
              {d.name}
            </button>
          ))}
        </div>
      </Field>
      <Field label="可见角色" hint="管理员总能看到全部文档">
        <div className="chips">
          <button
            type="button"
            className={`chip${value.roles.length ? '' : ' on'}`}
            onClick={() => onChange({ ...value, roles: [] })}
          >
            不限
          </button>
          {(Object.entries(roles) as [Role, string][]).map(([k, name]) => (
            <button
              type="button"
              key={k}
              className={`chip${value.roles.includes(k) ? ' on' : ''}`}
              onClick={() => onChange({ ...value, roles: toggle(value.roles, k) })}
            >
              {name}
            </button>
          ))}
        </div>
      </Field>
    </div>
  );
}

interface Picked {
  key: string;
  file: File;
  sent: number;
  state: 'wait' | 'sending' | 'done' | 'error';
  error: string;
}

function UploadDialog({
  config,
  depts,
  onClose,
  onUploaded,
}: {
  config: KbConfig;
  depts: Department[];
  onClose: () => void;
  onUploaded: () => void;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<Picked[]>([]);
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState<Scope>({ department_ids: [], roles: [] });
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const exts = Object.keys(config.types);
  const maxBytes = config.file_max_mb * 1048576;

  const add = (list: FileList | null) => {
    if (!list) return;
    const picked: Picked[] = [];
    for (const file of Array.from(list)) {
      const ext = `.${extOf(file.name)}`;
      const error = !exts.includes(ext)
        ? ['.doc', '.xls'].includes(ext)
          ? '老的 doc、xls 请先另存为 docx、xlsx'
          : '格式不支持'
        : file.size > maxBytes
          ? `超过 ${config.file_max_mb} MB`
          : '';
      picked.push({
        key: `${file.name}-${file.size}-${file.lastModified}`,
        file,
        sent: 0,
        state: error ? 'error' : 'wait',
        error,
      });
    }
    setFiles((old) => [...old, ...picked.filter((p) => !old.some((o) => o.key === p.key))]);
  };
  const patch = (key: string, p: Partial<Picked>) =>
    setFiles((old) => old.map((f) => (f.key === key ? { ...f, ...p } : f)));
  const pending = files.filter((f) => f.state === 'wait');

  const submit = async () => {
    setBusy(true);
    let ok = 0;
    for (const f of pending) {
      patch(f.key, { state: 'sending' });
      try {
        await uploadDocument(f.file, { ...scope, title: files.length === 1 ? title : '' }, (sent) =>
          patch(f.key, { sent }),
        );
        patch(f.key, { state: 'done', sent: f.file.size });
        ok += 1;
      } catch (e) {
        patch(f.key, { state: 'error', error: (e as Error).message });
      }
    }
    setBusy(false);
    onUploaded();
    if (ok === pending.length) {
      toast(`传好了 ${ok} 份，正在解析，可以关掉页面`);
      onClose();
    } else if (ok) toast(`传好了 ${ok} 份，${pending.length - ok} 份没传上，看列表里的原因`, 'err');
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(e.dataTransfer.files);
  };

  return (
    <Modal
      title="上传文档"
      onClose={busy ? () => {} : onClose}
      width={620}
      footer={
        <>
          <span className="muted small grow">{rulesText(config)}</span>
          <button className="btn" onClick={onClose} disabled={busy}>
            {files.some((f) => f.state === 'done') ? '完成' : '取消'}
          </button>
          <button className="btn primary" disabled={busy || !pending.length} onClick={submit}>
            {busy ? '上传中…' : pending.length ? `上传 ${pending.length} 份` : '上传'}
          </button>
        </>
      }
    >
      <button
        type="button"
        className={`imp-drop kb-drop${over ? ' over' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        disabled={busy}
      >
        <span className="imp-drop-ic">
          <Upload size={22} />
        </span>
        <strong>把文件拖到这里，或点击选择</strong>
        <small>可以一次选多份</small>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={exts.join(',')}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = '';
        }}
      />
      {files.length > 0 && (
        <ul className="kb-picked">
          {files.map((f) => (
            <li key={f.key} className={f.state}>
              <FileIcon name={f.file.name} size={16} />
              <div className="kb-picked-main">
                <div className="kb-picked-name">
                  <b>{f.file.name}</b>
                  <span className="muted">{fileSize(f.file.size)}</span>
                </div>
                {f.state === 'sending' && (
                  <span className="kb-bar">
                    <i style={{ width: `${Math.round((f.sent / f.file.size) * 100)}%` }} />
                  </span>
                )}
                {f.state === 'error' && <small className="red">{f.error}</small>}
                {f.state === 'done' && <small className="kb-ok">已上传，正在解析</small>}
              </div>
              {f.state !== 'sending' && f.state !== 'done' && !busy && (
                <button
                  className="icon-btn"
                  aria-label={`移除 ${f.file.name}`}
                  onClick={() => setFiles((old) => old.filter((o) => o.key !== f.key))}
                >
                  <X size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="form-grid kb-form">
        {files.length === 1 && (
          <Field label="文档标题" hint="不填用文件名">
            <input
              className="input"
              maxLength={config.title_max}
              placeholder={files[0].file.name.replace(/\.[^.]+$/, '')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
        )}
        <ScopePicker value={scope} onChange={setScope} depts={depts} roles={config.roles} />
      </div>
    </Modal>
  );
}

function EditDialog({
  doc,
  config,
  depts,
  onClose,
  onSaved,
}: {
  doc: KbDocument;
  config: KbConfig;
  depts: Department[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(doc.title);
  const [scope, setScope] = useState<Scope>({ department_ids: doc.department_ids, roles: doc.roles });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await updateDocument(doc.id, { title, ...scope });
      toast('已保存');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="标题与可见范围"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={busy || !title.trim()} onClick={submit}>
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="form-grid kb-form">
        <Field label="文档标题" required error={!title.trim() && '请填写文档标题'}>
          <input
            className="input"
            maxLength={config.title_max}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </Field>
        <ScopePicker value={scope} onChange={setScope} depts={depts} roles={config.roles} />
      </div>
    </Modal>
  );
}

function DeleteDialog({ doc, onClose, onDeleted }: { doc: KbDocument; onClose: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await deleteDocument(doc.id);
      toast(`已删除「${doc.title}」`);
      onDeleted();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`删除「${doc.title}」？`}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn danger" disabled={busy} onClick={submit}>
            删除
          </button>
        </>
      }
    >
      <p className="kb-confirm">原件和解析出的文字一起删除，不能恢复。</p>
    </Modal>
  );
}

/** 解析出的文字：# 开头的是标题，「第 N 页」是 PDF 的页码，其余一行一段。 */
function ParsedText({ text }: { text: string }) {
  return (
    <div className="kb-text">
      {text.split('\n').map((line, i) => {
        const key = `${i}`;
        const heading = /^(#{1,6}) (.*)$/.exec(line);
        if (heading) {
          const Tag = heading[1].length === 1 ? 'h3' : 'h4';
          return <Tag key={key}>{heading[2]}</Tag>;
        }
        if (/^第 \d+ 页$/.test(line))
          return (
            <div key={key} className="kb-page-mark">
              {line}
            </div>
          );
        return line ? <p key={key}>{line}</p> : <br key={key} />;
      })}
    </div>
  );
}

function DetailDrawer({
  id,
  admin,
  onClose,
  onChanged,
}: {
  id: number;
  admin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const closing = useClosing();
  const toast = useToast();
  const [doc, reload, error] = useLoad(() => getDocument(id), [id]);
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closing]);
  // 还在解析时每 3 秒看一次
  useEffect(() => {
    if (doc?.status !== 'parsing') return;
    const t = setInterval(reload, POLL_MS);
    return () => clearInterval(t);
  }, [doc?.status, reload]);
  const retry = async () => {
    try {
      await retryDocument(id);
      reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭只是鼠标快捷方式，键盘用 Esc（上面已监听）
    <div
      className={`kb-mask${closing ? ' closing' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside className="kb-drawer" role="dialog" aria-modal="true">
        {error ? (
          <Empty>{error}</Empty>
        ) : !doc ? (
          <Loading />
        ) : (
          <>
            <header className="kb-drawer-head">
              <FileIcon name={doc.filename} size={20} />
              <div className="kb-drawer-title">
                <h2>{doc.title}</h2>
                <p>
                  {doc.format} · {fileSize(doc.size)} · {doc.scope}可见 · {doc.uploader} 上传于{' '}
                  {fmtTime(doc.created_at, true)}
                </p>
              </div>
              <a className="btn" href={doc.url} target="_blank" rel="noreferrer" download={doc.filename}>
                <Download size={15} />
                原件
              </a>
              <button className="icon-btn" aria-label="关闭" onClick={onClose}>
                <X size={18} />
              </button>
            </header>
            <div className="kb-drawer-body">
              {doc.status === 'parsing' ? (
                <div className="kb-state">
                  <span className="spinner" />
                  <p>正在解析，一般几秒到一分钟</p>
                </div>
              ) : doc.status === 'failed' ? (
                <div className="kb-state failed">
                  <Badge tone="red" dot>
                    解析失败
                  </Badge>
                  <p>{doc.error}</p>
                  {admin && (
                    <button className="btn" onClick={retry}>
                      <RotateCcw size={15} />
                      重新解析
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="kb-text-head">
                    <span>解析出的文字</span>
                    <span className="muted">{sizeText(doc)}</span>
                  </div>
                  <ParsedText text={doc.text} />
                </>
              )}
            </div>
          </>
        )}
      </aside>
    </div>,
    document.body,
  );
}
