import { FileText, FolderPlus, Search, ShieldAlert, TriangleAlert, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { Doc, DocDetail, Kb } from '../../api/types';
import {
  Card,
  Empty,
  Field,
  LoadError,
  Loading,
  Modal,
  PageHead,
  press,
  Seg,
  Sheet,
  useAction,
  useLoad,
} from '../../components/ui';
import { ago, dt } from '../../format';
import { useSession } from '../../session';

const STATUS_CLS: Record<string, string> = { normal: '', expiring: 'soft', expired: 'danger', risky: 'danger' };

export default function Docs() {
  const { me, meta, reloadMeta } = useSession();
  const [sp, setSp] = useSearchParams();
  const [kbId, setKbId] = useState<number | null>(null);
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [q, setQ] = useState('');
  const { data: kbs, error: e1, reload: reloadKbs } = useLoad(() => api<Kb[]>('/api/kb'));
  const {
    data: docs,
    error: e2,
    reload,
  } = useLoad(
    () =>
      api<Doc[]>(
        `/api/kb/docs?${new URLSearchParams({ ...(kbId ? { kb_id: String(kbId) } : {}), ...(status ? { status } : {}), q })}`,
      ),
    [kbId, status, q],
  );
  const [newKb, setNewKb] = useState(false);
  const docId = sp.get('doc');
  const upload = sp.get('upload') === '1';
  const setParam = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const refresh = () => {
    reload();
    reloadKbs();
  };
  if (e1 || e2) return <LoadError error={e1 || e2} onRetry={refresh} />;
  if (!kbs) return <Loading />;
  const groups = Object.entries(meta.kb_scopes).map(([k, v]) => ({
    key: k,
    label: v,
    items: kbs.filter((x) => x.scope === k),
  }));
  const cur = kbs.find((k) => k.id === kbId);

  return (
    <div className="page">
      <PageHead
        title="知识库管理"
        sub="公共知识库全平台共用，小区私有库只给本小区的智能体用。改文档前看引用关系，评估影响范围"
        actions={
          me.can_write && (
            <>
              <button className="btn" onClick={() => setNewKb(true)}>
                <FolderPlus size={15} /> 新建知识库
              </button>
              <button className="btn primary" onClick={() => setParam('upload', '1')}>
                <Upload size={15} /> 上传文档
              </button>
            </>
          )
        }
      />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(220px, 260px) minmax(0, 1fr)' }}>
        <Card flush>
          <ul className="list">
            <li
              className={`clickable${kbId === null ? ' sel' : ''}`}
              style={kbId === null ? { background: 'var(--fill)' } : undefined}
              {...press(() => setKbId(null))}
            >
              <div className="li-main">
                <div className="li-title">全部文档</div>
              </div>
              <span className="num muted">{kbs.reduce((s, k) => s + k.docs, 0)}</span>
            </li>
          </ul>
          {groups.map((g) => (
            <div key={g.key}>
              <div className="muted small" style={{ padding: '12px 18px 4px', fontWeight: 600 }}>
                {g.label}
              </div>
              <ul className="list">
                {g.items.map((k) => (
                  <li
                    key={k.id}
                    className="clickable"
                    style={kbId === k.id ? { background: 'var(--fill)' } : undefined}
                    {...press(() => setKbId(k.id))}
                  >
                    <div className="li-main">
                      <div className="li-title">{k.name}</div>
                      <div className="li-sub">
                        {k.community?.name ?? k.folder} · {k.agents.length} 个智能体引用
                      </div>
                    </div>
                    {k.attention > 0 && (
                      <span className="tag danger" title="有过期、将过期或预检有风险的文档">
                        {k.attention}
                      </span>
                    )}
                    <span className="num muted">{k.docs}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
        <Card flush>
          <div className="toolbar">
            <Seg
              value={status}
              onChange={setStatus}
              items={[
                { value: '', label: '全部' },
                ...Object.entries(meta.doc_status).map(([k, v]) => ({ value: k, label: v })),
              ]}
            />
            <span className="grow" />
            <div className="search" style={{ width: 220 }}>
              <Search size={15} />
              <input className="input" placeholder="标题或内容" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          {cur && (
            <div className="notice-bar" style={{ margin: '14px 18px 0' }}>
              <FileText size={15} />
              <span>
                <b>{cur.name}</b>（{cur.scope_name}
                {cur.community ? ` · ${cur.community.name}` : ''}）{cur.description && `：${cur.description}`}。被{' '}
                {cur.agents.length ? cur.agents.map((a) => a.name).join('、') : '0 个智能体'}引用。
              </span>
            </div>
          )}
          {!docs ? (
            <Loading />
          ) : docs.length === 0 ? (
            <Empty>没有文档</Empty>
          ) : (
            <div className="table-wrap" style={{ marginTop: cur ? 8 : 0 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>文档</th>
                    <th>所属知识库</th>
                    <th>状态</th>
                    <th>有效期</th>
                    <th>版本</th>
                    <th>更新</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id} className="clickable" onClick={() => setParam('doc', String(d.id))}>
                      <td style={{ maxWidth: 340 }}>
                        <span className="cell-title">{d.title}</span>
                        <span className="cell-sub">
                          {d.filename} · {d.chars} 字
                        </span>
                      </td>
                      <td className="nowrap">{d.kb_name}</td>
                      <td>
                        <span className={`tag ${STATUS_CLS[d.status]}`}>{d.status_name}</span>
                      </td>
                      <td className="nowrap muted small">
                        {d.effective_at ?? '—'} 至 {d.expires_at ?? '长期'}
                      </td>
                      <td className="num">v{d.version}</td>
                      <td className="nowrap muted">
                        {ago(d.updated_at)}
                        <span className="cell-sub">{d.uploader?.name}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {docId && <DocSheet id={Number(docId)} onClose={() => setParam('doc', null)} onChanged={refresh} />}
      {upload && <UploadModal kbs={kbs} defaultKb={kbId} onClose={() => setParam('upload', null)} onDone={refresh} />}
      {newKb && (
        <NewKb
          onClose={() => setNewKb(false)}
          onDone={() => {
            reloadKbs();
            reloadMeta();
          }}
        />
      )}
    </div>
  );
}

function DocSheet({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { me } = useSession();
  const { data: d, error, reload } = useLoad(() => api<DocDetail>(`/api/kb/docs/${id}`), [id]);
  const [edit, setEdit] = useState<{
    title: string;
    content: string;
    effective_at: string;
    expires_at: string;
    note: string;
  } | null>(null);
  const { busy, run } = useAction();
  const done = () => {
    reload();
    onChanged();
  };
  return (
    <Sheet
      title={d?.title ?? '文档'}
      onClose={onClose}
      width={760}
      extra={d && <span className={`tag ${STATUS_CLS[d.status]}`}>{d.status_name}</span>}
      footer={
        me.can_write && d
          ? (close) =>
              edit ? (
                <>
                  <button className="btn" onClick={() => setEdit(null)}>
                    取消
                  </button>
                  <button
                    className="btn primary"
                    disabled={busy || !edit.title.trim() || !edit.content.trim()}
                    onClick={async () => {
                      const r = await run(
                        () =>
                          api(`/api/kb/docs/${d.id}`, {
                            method: 'PUT',
                            json: {
                              ...edit,
                              effective_at: edit.effective_at || null,
                              expires_at: edit.expires_at || null,
                            },
                          }),
                        '已保存，引用它的智能体立即按新内容回答',
                      );
                      if (r) {
                        setEdit(null);
                        done();
                      }
                    }}
                  >
                    保存为 v{d.version + 1}
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="btn"
                    onClick={async () => {
                      if (await run(() => api(`/api/kb/docs/${d.id}`, { method: 'DELETE' }), '已删除')) {
                        onChanged();
                        close();
                      }
                    }}
                  >
                    删除
                  </button>
                  <button
                    className="btn primary"
                    onClick={() =>
                      setEdit({
                        title: d.title,
                        content: d.content,
                        effective_at: d.effective_at ?? '',
                        expires_at: d.expires_at ?? '',
                        note: '',
                      })
                    }
                  >
                    更新文档
                  </button>
                </>
              )
          : undefined
      }
    >
      {error && <LoadError error={error} onRetry={reload} />}
      {!d && !error && <Loading />}
      {d && (
        <>
          {d.references.length > 0 && (
            <div className="notice-bar" style={{ marginBottom: 14 }}>
              <TriangleAlert size={15} />
              <span>
                改这份文档会影响 <b>{d.references.length}</b> 个智能体：
                {d.references.map((r) => `${r.name}（${r.status_name} v${r.version}）`).join('、')}
              </span>
            </div>
          )}
          {d.status === 'expired' && (
            <div className="notice-bar danger" style={{ marginBottom: 14 }}>
              <TriangleAlert size={15} />
              已过期（{d.expires_at}）。智能体可能还在用旧口径回答，请替换成新文件或删除。
            </div>
          )}
          {d.scan.length > 0 && (
            <div
              className={`notice-bar${d.scan_ok ? '' : ' danger'}`}
              style={{ marginBottom: 14, alignItems: 'center' }}
            >
              <ShieldAlert size={15} />
              <span className="grow">
                入库预检命中 {d.scan.length} 处：{d.scan.map((s) => `${s.kind} ${s.text}`).join('；')}
                {d.scan_ok ? '（已人工确认可以入库）' : '。确认是公开信息（如服务电话）后才算入库。'}
              </span>
              {!d.scan_ok && me.can_write && (
                <button
                  className="btn sm"
                  onClick={() =>
                    run(() => api(`/api/kb/docs/${d.id}/confirm-scan`, { method: 'POST' }), '已确认').then(
                      (r) => r && done(),
                    )
                  }
                >
                  确认无风险
                </button>
              )}
            </div>
          )}
          {edit ? (
            <div className="form-grid">
              <Field label="标题" required full htmlFor="d-title">
                <input
                  id="d-title"
                  className="input"
                  value={edit.title}
                  onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                />
              </Field>
              <Field label="生效日期" htmlFor="d-eff">
                <input
                  id="d-eff"
                  type="date"
                  className="input"
                  value={edit.effective_at}
                  onChange={(e) => setEdit({ ...edit, effective_at: e.target.value })}
                />
              </Field>
              <Field label="到期日期" help="到期前 30 天会提醒" htmlFor="d-exp">
                <input
                  id="d-exp"
                  type="date"
                  className="input"
                  value={edit.expires_at}
                  onChange={(e) => setEdit({ ...edit, expires_at: e.target.value })}
                />
              </Field>
              <Field label="内容" required full htmlFor="d-content">
                <textarea
                  id="d-content"
                  className="textarea"
                  rows={14}
                  value={edit.content}
                  onChange={(e) => setEdit({ ...edit, content: e.target.value })}
                />
              </Field>
              <Field label="更新说明" full htmlFor="d-note">
                <input
                  id="d-note"
                  className="input"
                  value={edit.note}
                  placeholder="如：按 2026 年新标准更新"
                  onChange={(e) => setEdit({ ...edit, note: e.target.value })}
                />
              </Field>
            </div>
          ) : (
            <>
              <dl className="kv" style={{ margin: '0 0 16px' }}>
                <div>
                  <dt>所属知识库</dt>
                  <dd>{d.kb_name}</dd>
                </div>
                <div>
                  <dt>有效期</dt>
                  <dd>
                    {d.effective_at ?? '—'} 至 {d.expires_at ?? '长期'}
                  </dd>
                </div>
                <div>
                  <dt>版本</dt>
                  <dd>
                    v{d.version} · {d.uploader?.name} · {dt(d.updated_at)}
                  </dd>
                </div>
              </dl>
              <div className="section-title">在线预览</div>
              <div className="card pre" style={{ padding: 16, lineHeight: 1.8, background: '#fafafb' }}>
                {d.content}
              </div>
              {d.history.length > 0 && (
                <>
                  <div className="section-title">历史版本</div>
                  <ul className="list card">
                    {d.history.map((h) => (
                      <li key={h.version}>
                        <b className="num">v{h.version}</b>
                        <div className="li-main">
                          <div className="li-sub">
                            {h.note} · {h.author?.name ?? '—'} · {dt(h.created_at)} · {h.chars} 字
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

function UploadModal({
  kbs,
  defaultKb,
  onClose,
  onDone,
}: {
  kbs: Kb[];
  defaultKb: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [kb, setKb] = useState(defaultKb ?? kbs[0]?.id ?? 0);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [eff, setEff] = useState('');
  const [exp, setExp] = useState('');
  const [scan, setScan] = useState<{ chars: number; preview: string; scan: { kind: string; text: string }[] } | null>(
    null,
  );
  const [confirmRisk, setConfirmRisk] = useState(false);
  const { busy, run } = useAction();
  const pick = async (f: File | null) => {
    setFile(f);
    setScan(null);
    setConfirmRisk(false);
    if (!f) return;
    if (!title) setTitle(f.name.replace(/\.(docx|txt|md)$/i, ''));
    const fd = new FormData();
    fd.append('file', f);
    const r = await run(() => api<typeof scan>('/api/kb/scan', { method: 'POST', body: fd }));
    if (r) setScan(r);
  };
  return (
    <Modal
      title="上传文档"
      onClose={onClose}
      width={680}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !file || !scan || !title.trim() || (scan.scan.length > 0 && !confirmRisk)}
            onClick={async () => {
              if (!file) return;
              const fd = new FormData();
              fd.append('kb_id', String(kb));
              fd.append('title', title);
              fd.append('effective_at', eff);
              fd.append('expires_at', exp);
              fd.append('confirm_risk', String(confirmRisk));
              fd.append('file', file);
              const r = await run(() => api('/api/kb/docs', { method: 'POST', body: fd }), '已入库');
              if (r) {
                onDone();
                close();
              }
            }}
          >
            入库
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="知识库" required htmlFor="u-kb">
          <select id="u-kb" className="select" value={kb} onChange={(e) => setKb(Number(e.target.value))}>
            {kbs.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}（{k.scope_name}）
              </option>
            ))}
          </select>
        </Field>
        <Field label="文件" required help=".docx / .txt / .md，5 MB 以内" htmlFor="u-file">
          <input
            id="u-file"
            type="file"
            className="input"
            style={{ paddingTop: 5 }}
            accept=".docx,.txt,.md"
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
        </Field>
        <Field label="标题" required full htmlFor="u-title">
          <input id="u-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="生效日期" htmlFor="u-eff">
          <input id="u-eff" type="date" className="input" value={eff} onChange={(e) => setEff(e.target.value)} />
        </Field>
        <Field label="到期日期" help="政策类文件一定要填，到期前提醒" htmlFor="u-exp">
          <input id="u-exp" type="date" className="input" value={exp} onChange={(e) => setExp(e.target.value)} />
        </Field>
      </div>
      {busy && !scan && <Loading />}
      {scan && (
        <div className="stack" style={{ marginTop: 16 }}>
          {scan.scan.length === 0 ? (
            <div className="notice-bar">
              <ShieldAlert size={15} />
              预检通过：{scan.chars} 字，没有发现手机号、身份证号、门牌住址、银行卡号和风险内容。
            </div>
          ) : (
            <div className="notice-bar danger" style={{ display: 'block' }}>
              <b>预检发现 {scan.scan.length} 处敏感信息，入库前请先处理：</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {scan.scan.map((s) => (
                  <li key={s.kind + s.text}>
                    {s.kind}：{s.text}
                  </li>
                ))}
              </ul>
              <label className="check" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={confirmRisk} onChange={(e) => setConfirmRisk(e.target.checked)} />
                已核实是可以公开的信息（如物业服务电话），确认入库
              </label>
            </div>
          )}
          <div className="section-title" style={{ margin: 0 }}>
            内容预览
          </div>
          <div
            className="card pre small"
            style={{ padding: 12, maxHeight: 200, overflow: 'auto', background: '#fafafb' }}
          >
            {scan.preview}
          </div>
        </div>
      )}
    </Modal>
  );
}

function NewKb({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { meta } = useSession();
  const [f, setF] = useState({
    name: '',
    scope: 'public',
    community_id: meta.communities[0]?.id ?? null,
    folder: meta.kb_folders[0],
    description: '',
  });
  const { busy, run } = useAction();
  return (
    <Modal
      title="新建知识库"
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !f.name.trim()}
            onClick={async () => {
              const r = await run(() => api('/api/kb', { method: 'POST', json: f }), '已新建');
              if (r) {
                onDone();
                close();
              }
            }}
          >
            新建
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="名称" required full htmlFor="k-name">
          <input id="k-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="类型" htmlFor="k-scope">
          <select
            id="k-scope"
            className="select"
            value={f.scope}
            onChange={(e) => setF({ ...f, scope: e.target.value })}
          >
            {Object.entries(meta.kb_scopes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {f.scope === 'community' ? (
          <Field label="小区" htmlFor="k-comm">
            <select
              id="k-comm"
              className="select"
              value={f.community_id ?? ''}
              onChange={(e) => setF({ ...f, community_id: Number(e.target.value) })}
            >
              {meta.communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="目录" htmlFor="k-folder">
            <select
              id="k-folder"
              className="select"
              value={f.folder}
              onChange={(e) => setF({ ...f, folder: e.target.value })}
            >
              {meta.kb_folders.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label="说明" full htmlFor="k-desc">
          <input
            id="k-desc"
            className="input"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
