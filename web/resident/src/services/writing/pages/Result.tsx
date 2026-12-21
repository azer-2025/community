import { Camera, Copy, PenLine, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AppleDisclosure,
  ApplePromptComposer,
  Button,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, copyText, deleteRecord, getRecord, type Rec, rewriteFragment, saveFinalDraft, timeText } from '../api';
import { rise } from '../parts';

/** 一次结果：写作 / 译文 / 润色后的全文（润色另有逐字标出的改动和每处为什么改），复制、删除、再来一次。 */
export default function Result() {
  const id = Number(useParams().id);
  const [rec, reload, error] = useLoad(() => getRecord(id), [id]);
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<number>();
  const toast = useToast();
  const navigate = useNavigate();

  const copy = async () => {
    if (!rec) return;
    try {
      await copyText(rec.copy);
      toast('复制好了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const remove = async () => {
    if (!window.confirm('删掉这条记录？')) return;
    setBusy(true);
    try {
      await deleteRecord(id);
      navigate(`${BASE}/history`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  if (rec && rec.id === editId) return <DraftEditor key={rec.id} rec={rec} onClose={() => setEditId(undefined)} />;

  return (
    <div className="r-page wr-page">
      <NavBar title={rec ? rec.mode_name : '结果'} />
      <div className="r-scroll wr-scroll">
        {error ? <ErrorState message={error} onRetry={reload} /> : !rec ? <ResultSkeleton /> : <Body rec={rec} />}
      </div>
      {!rec && !error && (
        <div className="wr-bar">
          <Button kind="ghost" disabled aria-label="删除">
            <Trash2 size={18} />
          </Button>
          <Button kind="ghost" disabled>
            <PenLine size={17} />
            修改这份稿
          </Button>
          <Button disabled>
            <Copy size={18} />
            复制
          </Button>
        </div>
      )}
      {rec && (
        <div className="wr-bar">
          <Button kind="ghost" onClick={remove} loading={busy} aria-label="删除">
            <Trash2 size={18} />
          </Button>
          <Button kind="ghost" onClick={() => setEditId(rec.id)}>
            <PenLine size={17} />
            修改这份稿
          </Button>
          <Button onClick={copy}>
            <Copy size={18} />
            复制
          </Button>
        </div>
      )}
    </div>
  );
}

function DraftEditor({ rec, onClose }: { rec: Rec; onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(rec.result);
  const [goal, setGoal] = useState('');
  const [range, setRange] = useState({ start: 0, end: 0 });
  const [preview, setPreview] = useState<{ start: number; end: number; next: string }>();
  const [busy, setBusy] = useState<'rewrite' | 'save'>();
  const selected = draft.slice(range.start, range.end);
  const dirty = draft.trim() !== rec.result.trim();
  const previewRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (preview) previewRef.current?.scrollIntoView({ block: 'nearest' });
  }, [preview]);
  const cancel = () => {
    if (!busy && ((!dirty && !preview) || window.confirm('退出会放弃本次未保存的新改动，原稿保留。继续退出？')))
      onClose();
  };

  const rewrite = async () => {
    if (busy || !selected.trim()) return;
    setBusy('rewrite');
    setPreview(undefined);
    try {
      const r = await rewriteFragment(rec.id, selected, goal);
      setPreview({ ...range, next: r.text });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(undefined);
    }
  };

  const save = async () => {
    if (!dirty || busy || preview) return;
    setBusy('save');
    try {
      const final = await saveFinalDraft(rec.id, draft);
      toast('已另存定稿，原稿保留');
      onClose();
      navigate(`${BASE}/r/${final.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(undefined);
    }
  };

  return (
    <div className="r-page wr-page">
      <NavBar
        title="修改草稿"
        compact
        onBack={cancel}
        right={
          <Button kind="ghost" disabled={Boolean(busy)} onClick={cancel}>
            取消
          </Button>
        }
      />
      <div className="r-scroll wr-scroll wr-editor">
        <AppleDisclosure title="查看原稿（不会被覆盖）" compact>
          <p className="wr-out-text">{rec.result}</p>
        </AppleDisclosure>
        <label htmlFor="wr-draft">草稿</label>
        <textarea
          id="wr-draft"
          ref={field}
          className="wr-edit-content"
          rows={8}
          value={draft}
          maxLength={12000}
          readOnly={Boolean(busy || preview)}
          onChange={(e) => {
            setDraft(e.target.value);
            setRange({ start: 0, end: 0 });
          }}
          onSelect={(e) => {
            setRange({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd });
          }}
        />
        <p className="wr-note" role="status">
          {selected.length > 3000
            ? '最多改写 3000 字，请缩小选区。'
            : selected.trim()
              ? `已选 ${selected.length} 字，AI 只会收到这段文字和修改要求。`
              : '直接编辑，或选中一段文字让 AI 改写。'}
        </p>
        <ApplePromptComposer
          value={goal}
          onChange={setGoal}
          onSubmit={rewrite}
          maxLength={160}
          loading={busy === 'rewrite'}
          disabled={!selected.trim() || selected.length > 3000 || Boolean(busy || preview)}
          placeholder="例如：更简洁，保留日期和数字（先在上方选中片段）"
          ariaLabel="怎么改"
          submitLabel="预览局部改写"
          leftActions={
            <span className="ap-composer-count">
              <Sparkles size={12} style={{ verticalAlign: -1, marginRight: 4 }} aria-hidden="true" />
              {selected.trim() ? `已选 ${selected.length} 字` : '局部改写'}
            </span>
          }
        />
        {preview && (
          <section ref={previewRef} aria-label="改写对照" className="wr-rewrite-preview">
            <strong>原片段</strong>
            <p className="wr-out-text">{draft.slice(preview.start, preview.end)}</p>
            <strong>建议片段</strong>
            <p className="wr-out-text">{preview.next}</p>
            <div className="wr-editor-actions">
              <Button kind="ghost" onClick={() => setPreview(undefined)}>
                保留原文
              </Button>
              <Button
                disabled={draft.length - (preview.end - preview.start) + preview.next.length > 12000}
                onClick={() => {
                  setDraft(draft.slice(0, preview.start) + preview.next + draft.slice(preview.end));
                  setPreview(undefined);
                  setRange({ start: 0, end: 0 });
                  field.current?.focus();
                }}
              >
                采用这段
              </Button>
            </div>
          </section>
        )}
      </div>
      <div className="wr-bar">
        <Button onClick={save} loading={busy === 'save'} disabled={!dirty || !draft.trim() || Boolean(busy || preview)}>
          另存为定稿
        </Button>
      </div>
    </div>
  );
}

function Body({ rec }: { rec: Rec }) {
  return (
    <>
      <article className="wr-paper wr-read wr-in">
        <div className="wr-out-head">
          <h2>{rec.title}</h2>
          <span className="wr-ai">
            <Sparkles size={14} aria-hidden="true" />
            {rec.label}
          </span>
        </div>
        <div className="wr-meta">
          {rec.from_photo && (
            <span>
              <Camera size={14} /> 拍照
            </span>
          )}
          <span>{timeText(rec.created_at)}</span>
          {rec.tokens ? <span>约 {rec.tokens} Token</span> : <span className="wr-done">另存定稿</span>}
        </div>
        <div className="wr-out-text">{rec.result}</div>
      </article>
      {rec.mode === 'polish' && (
        <>
          <div className="wr-sec">
            <h3>
              改了哪里<em>{rec.changes.length || ''}</em>
            </h3>
          </div>
          {rec.diff.every((d) => d.op === 'eq') ? (
            <p className="wr-note">没发现要改的地方，原文就挺好。</p>
          ) : (
            <div className="wr-out wr-diff wr-in" style={rise(2)}>
              {rec.diff.map((d, k) => {
                const Tag = d.op === 'del' ? 'del' : d.op === 'ins' ? 'ins' : 'span';
                // biome-ignore lint/suspicious/noArrayIndexKey: 逐字比对出的片段，顺序固定
                return <Tag key={k}>{d.text}</Tag>;
              })}
            </div>
          )}
          {rec.changes.length > 0 && (
            <ul className="wr-changes">
              {rec.changes.map((c, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 改动说明按原文顺序，可能有两处一样的
                <li key={k} className="wr-in" style={rise(3 + k)}>
                  <span>
                    <del>{c.from || '（无）'}</del> → <ins>{c.to || '（删掉）'}</ins>
                  </span>
                  {c.why && <small>{c.why}</small>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {rec.mode !== 'polish' && (
        <>
          <div className="wr-sec">
            <h3>{rec.mode === 'write' ? '写作要点' : '原文'}</h3>
          </div>
          <div className="wr-out wr-src wr-in" style={rise(2)}>
            <div className="wr-out-text">{rec.source}</div>
          </div>
        </>
      )}
      <p className="wr-note">
        {rec.mode === 'write'
          ? '【】里是要您自己补的内容。AI 只按写作要点写，用之前读一遍。'
          : rec.mode === 'translate'
            ? '机器翻译仅供参考，合同、病历、证件等重要内容请找专业翻译核对。'
            : '划线表示删除，绿色表示新增。使用前请核对内容。'}
        复制时会保留 AI 生成标识。
      </p>
    </>
  );
}

function ResultSkeleton() {
  return (
    <Skeleton className="wr-paper wr-read">
      <Sk w="38%" h={22} />
      <Sk w="52%" h={14} style={{ margin: '12px 0 28px' }} />
      <SkText widths={['30%', 0, '96%', '90%', '98%', 0, '94%', '92%', '20%', 0, '40%', '22%']} size={16} gap={14} />
    </Skeleton>
  );
}
