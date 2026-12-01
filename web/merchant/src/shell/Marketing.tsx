import {
  Check,
  Copy,
  CopyPlus,
  Eye,
  ImagePlus,
  Megaphone,
  MousePointerClick,
  Pencil,
  Send,
  Sparkles,
  Store,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import {
  type Action,
  actContent,
  addImage,
  type Channel,
  type Content,
  checkText,
  copyContent,
  exportText,
  type Flag,
  generate,
  getMeta,
  listContents,
  type MarketingMeta,
  pushContent,
  removeImage,
  type Status,
  saveContent,
} from '../api/marketing';
import { useHome } from './home';
import { SubPage } from './Layout';
import { StorePicker } from './StorePicker';
import { useToast } from './ui';
import './biz.css';

const AI_LINE = '（内容由 AI 生成）'; // docs/rules/ai_label.md：复制、导出时接口在文末加这一行
const PLACEHOLDER = '〔待补'; // docs/rules/marketing.md：还有〔待补：…〕的不能确认

type Tab = 'new' | Status | 'all';
const TABS: { key: Tab; label: string }[] = [
  { key: 'new', label: '写新的' },
  { key: 'draft', label: '草稿' },
  { key: 'confirmed', label: '已确认' },
  { key: 'published', label: '已发布' },
  { key: 'all', label: '全部' },
];

const errText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/**
 * 营销内容（B2-58、B3-56～B3-59、B4-52～B4-55、B5-53）：选渠道、商品、风格一次出 3 稿；违禁词标红、改稿实时再查；
 * 确认后才能复制、发布到居民端周边好店、推给同意接收的居民；历史稿复制一份接着改；AI 配图；浏览点击统计。店长才能用。
 */
export function Marketing({ back }: { back: () => void }) {
  // 经营页「周边好店」点进来带 ?tab=published，直接看已经发到周边好店的
  const [tab, setTab] = useState<Tab>(() => {
    const want = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((t) => t.key === want) ? (want as Tab) : 'new';
  });
  const [meta, setMeta] = useState<MarketingMeta | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getMeta().then(setMeta, (e) => setError(errText(e)));
  }, []);
  return (
    <SubPage title="营销内容" back={back}>
      <div className="dm-seg mk-tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {tab === 'new' ? (
        meta ? (
          <Compose meta={meta} />
        ) : (
          !error && <i className="sk mc-ord-sk" />
        )
      ) : (
        <History status={tab === 'all' ? undefined : tab} meta={meta} />
      )}
    </SubPage>
  );
}

/* ---------------- 写新的 ---------------- */

function Compose({ meta }: { meta: MarketingMeta }) {
  const { me } = useHome();
  const toast = useToast();
  const [channel, setChannel] = useState<Channel>('moments');
  const [tone, setTone] = useState(meta.tones[0]);
  const [storeId, setStoreId] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [promo, setPromo] = useState('');
  const [points, setPoints] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Content[]>([]);

  const products = meta.products.filter((p) => storeId === null || p.store_id === storeId);
  const names = [...new Map(products.map((p) => [p.name, p])).values()];
  const ready = promo.trim() || points.trim() || picked.length > 0;
  const toggle = (id: number) => setPicked((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));

  const run = () => {
    setBusy(true);
    generate({ channel, tone, promo, points, product_ids: picked, store_id: storeId }).then(
      (d) => {
        setBusy(false);
        setDrafts(d);
        // D-238：信息不全时提示继续填，而不是让模型自己编；稿子里的〔待补〕也一并提示
        const needs = [...new Set(d.flatMap((x) => x.needs ?? []))];
        if (needs.length) toast(`请继续填写：${needs.join('、')}`);
      },
      (e) => {
        setBusy(false);
        toast(errText(e));
      },
    );
  };

  return (
    <>
      <div className="dm-group mk-form">
        <div className="mk-f">
          <span>发到哪里</span>
          <div className="mk-opts">
            {(Object.keys(meta.channels) as Channel[]).map((c) => (
              <button key={c} className={channel === c ? 'on' : ''} onClick={() => setChannel(c)}>
                {meta.channels[c]}
              </button>
            ))}
          </div>
        </div>
        <div className="mk-f">
          <span>风格</span>
          <div className="mk-opts">
            {meta.tones.map((t) => (
              <button key={t} className={tone === t ? 'on' : ''} onClick={() => setTone(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
        {me.merchant.store_list.length > 1 && (
          <div className="mk-f">
            <span>哪家门店</span>
            <StorePicker
              stores={me.merchant.store_list}
              value={storeId}
              onChange={(id) => {
                setStoreId(id);
                setPicked([]);
              }}
            />
          </div>
        )}
        {names.length > 0 && (
          <div className="mk-f">
            <span>推哪些商品</span>
            <div className="mk-opts wrap">
              {names.map((p) => (
                <button
                  key={p.id}
                  className={picked.includes(p.id) ? 'on' : ''}
                  aria-pressed={picked.includes(p.id)}
                  onClick={() => toggle(p.id)}
                >
                  {p.name}
                  {p.price_fen != null && <small> {p.price_fen / 100} 元</small>}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="mk-f">
          <span>这次推什么</span>
          <textarea
            rows={2}
            maxLength={meta.brief_max}
            value={promo}
            onChange={(e) => setPromo(e.target.value)}
            placeholder="新品、活动、到货，写上价格和时间。如：这周起每天早上 6 点开门"
          />
        </label>
        <label className="mk-f">
          <span>卖点</span>
          <textarea
            rows={2}
            maxLength={meta.brief_max}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            placeholder="只写真实的。如：芝麻酱自己磨的，面是当天早上现烫"
          />
        </label>
      </div>
      <p className="mc-note">文案只用你给的信息：没写的价格、地址不会编，会用〔待补：…〕标出来让你补，补完才能确认。</p>
      <div className="mc-asks">
        <button className="dm-btn" onClick={run} disabled={!ready || busy}>
          <Sparkles size={16} />
          {busy ? '正在写，几秒钟…' : `生成 ${meta.drafts} 稿`}
        </button>
      </div>
      {drafts.length > 0 && (
        <div className="mk-list">
          {drafts.map((d, i) => (
            <Draft
              key={d.id}
              title={`第 ${i + 1} 稿`}
              initial={d}
              meta={meta}
              onChange={(next) =>
                setDrafts((all) => all.map((x) => (x.id === next.id ? { ...next, hint: x.hint } : x)))
              }
              onCopied={(c) => setDrafts((all) => [c, ...all])}
            />
          ))}
        </div>
      )}
    </>
  );
}

/* ---------------- 历史稿 ---------------- */

function History({ status, meta }: { status?: Status; meta: MarketingMeta | null }) {
  const [items, setItems] = useState<Content[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    listContents({ status }).then(
      (r) => {
        setItems(r.items);
        setError('');
      },
      (e) => setError(errText(e)),
    );
  }, [status]);
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);
  return (
    <>
      {error && <div className="dm-banner">历史稿没读出来：{error}</div>}
      {!items && !error && <i className="sk mc-ord-sk" />}
      {items?.length === 0 && <div className="dm-empty">这里还没有内容，去「写新的」生成几稿</div>}
      <div className="mk-list">
        {items?.map((c) => (
          <Draft
            key={c.id}
            initial={c}
            meta={meta}
            folded
            onChange={(next) =>
              setItems((all) =>
                (all ?? [])
                  .map((x) => (x.id === next.id ? next : x))
                  .filter((x) => !status || x.status === status || x.id === next.id),
              )
            }
            onCopied={() => load()}
          />
        ))}
      </div>
    </>
  );
}

/* ---------------- 一条内容 ---------------- */

/** 文字里的违禁词标红；位置来自接口的 check() */
function Marked({ text, flags }: { text: string; flags: Flag[] }) {
  const parts = [];
  let at = 0;
  for (const f of flags) {
    if (f.start > at) parts.push(<Fragment key={`t${at}`}>{text.slice(at, f.start)}</Fragment>);
    parts.push(
      <mark key={`m${f.start}`} title={f.category}>
        {text.slice(f.start, f.end)}
      </mark>,
    );
    at = f.end;
  }
  parts.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

/** 小红书正文：去掉第一行标题和最后一行话题（标题、话题单独显示） */
function xhsBody(c: Content): string {
  const lines = c.body.split('\n');
  if (c.title && lines[0]?.includes(c.title)) lines.shift();
  if (c.tags.length && /#/.test(lines.at(-1) ?? '')) lines.pop();
  return lines
    .join('\n')
    .replace(/^正文\s*[：:]\s*/, '')
    .trim();
}

const STATUS_TONE: Record<Status, string> = { draft: 'gray', confirmed: 'blue', published: 'green', withdrawn: 'gray' };

function Draft({
  initial,
  meta,
  title,
  folded = false,
  onChange,
  onCopied,
}: {
  initial: Content;
  meta: MarketingMeta | null;
  title?: string;
  folded?: boolean;
  onChange: (c: Content) => void;
  onCopied: (c: Content) => void;
}) {
  const toast = useToast();
  const [c, setC] = useState(initial);
  const [open, setOpen] = useState(!folded);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(initial.body);
  const [flags, setFlags] = useState(initial.flagged);
  const [busy, setBusy] = useState('');

  useEffect(() => setC(initial), [initial]);

  // 改稿时停下 0.4 秒就再查一遍违禁词；查不了的时候把原因显示出来，不装作没有违禁词
  const [checkError, setCheckError] = useState('');
  useEffect(() => {
    if (!editing) return;
    const t = setTimeout(() => {
      checkText(text).then(
        (r) => {
          setFlags(r.flagged);
          setCheckError('');
        },
        (e) => setCheckError(errText(e)),
      );
    }, 400);
    return () => clearTimeout(t);
  }, [text, editing]);

  const update = (next: Content) => {
    setC(next);
    onChange(next);
  };
  const run = (what: string, job: () => Promise<unknown>) => {
    setBusy(what);
    job().then(
      () => setBusy(''),
      (e) => {
        setBusy('');
        toast(errText(e));
      },
    );
  };

  const save = () =>
    run('save', async () => {
      const next = await saveContent(c.id, text);
      update(next);
      setFlags(next.flagged);
      setEditing(false);
      toast('已保存');
    });
  const act = (action: Action, done: string) =>
    run(action, async () => {
      update(await actContent(c.id, action));
      toast(done);
    });
  const copyAll = () =>
    run('export', async () => {
      const full = await exportText(c.id);
      await navigator.clipboard.writeText(full).catch(() => {
        throw new Error('这个浏览器不让复制，长按正文自己复制');
      });
      toast('已复制，文末带「内容由 AI 生成」');
    });
  const duplicate = () =>
    run('copy', async () => {
      const next = await copyContent(c.id);
      onCopied(next);
      toast('复制了一份草稿，可以接着改');
    });
  const image = () =>
    run('image', async () => {
      const added = await addImage(c.id);
      update(added);
      // D-237：两次都没画对商品时会退成场景图，得告诉商户这张不是商品图，别当成实拍发出去
      toast(added.image_kind === 'scene' ? '配好了一张场景图（这次没画成商品，可以再试一张）' : '配好了一张图');
    });
  const dropImage = (fileId: number) => run('image', async () => update(await removeImage(c.id, fileId)));
  const push = () =>
    run('push', async () => {
      const r = await pushContent(c.id);
      update(r.content);
      const skipped = r.skipped_full ? `；${r.skipped_full} 户这周已经收满 ${r.per_week} 条，没推` : '';
      toast(r.households ? `推给了 ${r.households} 户（${r.residents} 人）${skipped}` : `没有可推的居民${skipped}`);
    });

  const shownFlags = editing ? flags : c.flagged;
  const waiting = c.body.includes(PLACEHOLDER);
  const head = (
    <header className="mk-h">
      <b>{title ?? c.channel_name}</b>
      {title && <span className="mk-badge">{c.channel_name}</span>}
      <span className={`mk-badge ${STATUS_TONE[c.status]}`}>{c.status_name}</span>
      <span className="mk-badge purple">AI 生成</span>
      {shownFlags.length > 0 && <span className="mk-badge red">{shownFlags.length} 处违禁词</span>}
    </header>
  );

  if (!open)
    return (
      <button className="dm-group mk-card folded" onClick={() => setOpen(true)}>
        {head}
        <p className="mk-peek">{c.title || c.body.split('\n')[0]}</p>
        <Numbers c={c} />
      </button>
    );

  return (
    <section className="dm-group mk-card">
      {head}
      {editing ? (
        <>
          <textarea className="mk-edit" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          {checkError && <p className="mk-flags">违禁词没查成：{checkError}</p>}
          {flags.length > 0 && (
            <div className="mk-body mk-preview">
              <Marked text={text} flags={flags} />
            </div>
          )}
        </>
      ) : shownFlags.length > 0 ? (
        <div className="mk-body">
          <Marked text={c.body} flags={c.flagged} />
        </div>
      ) : c.channel === 'xhs' && c.title ? (
        <div className="mk-body">
          <h4>{c.title}</h4>
          {xhsBody(c)}
          {c.tags.length > 0 && (
            <div className="mk-tags">
              {c.tags.map((t) => (
                <span key={t}>#{t}</span>
              ))}
            </div>
          )}
        </div>
      ) : c.channel === 'douyin' && c.shots.length > 0 ? (
        <Shots c={c} />
      ) : (
        <div className="mk-body">{c.body}</div>
      )}
      {!editing && <p className="mk-ai">{AI_LINE}</p>}

      {c.images.length > 0 && (
        <div className="mk-imgs">
          {c.images.map((img) => (
            <figure key={img.id}>
              <img src={img.url} alt="AI 配图" />
              <figcaption>AI 生成</figcaption>
              {c.status === 'draft' && (
                <button aria-label="删掉这张图" onClick={() => dropImage(img.id)} disabled={!!busy}>
                  <X size={14} />
                </button>
              )}
            </figure>
          ))}
        </div>
      )}
      {shownFlags.length > 0 && (
        <p className="mk-flags">
          <TriangleAlert size={15} />
          {shownFlags.map((f) => `「${f.word}」${f.category}`).join('、')}，改掉才能确认
        </p>
      )}
      {!editing && waiting && c.status === 'draft' && (
        <p className="mk-flags">
          <TriangleAlert size={15} />
          稿子里还有〔待补：…〕，补上真实信息才能确认
        </p>
      )}
      {c.hint && !editing && <p className="mk-hint">{c.hint}</p>}
      <Numbers c={c} />

      <footer className="mk-acts">
        {editing ? (
          <>
            <button
              className="dm-btn dm-btn-l dm-btn-s"
              onClick={() => {
                setEditing(false);
                setText(c.body);
                setFlags(c.flagged);
              }}
              disabled={!!busy}
            >
              取消
            </button>
            <button className="dm-btn dm-btn-s" onClick={save} disabled={!!busy || !text.trim()}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </>
        ) : (
          <>
            {c.status === 'draft' && (
              <>
                <button
                  className="dm-btn dm-btn-l dm-btn-s"
                  onClick={() => {
                    setText(c.body);
                    setEditing(true);
                  }}
                >
                  <Pencil size={14} />
                  改一改
                </button>
                <button
                  className="dm-btn dm-btn-l dm-btn-s"
                  onClick={image}
                  disabled={!!busy || c.images.length >= (meta?.images_max ?? 3)}
                >
                  <ImagePlus size={14} />
                  {busy === 'image' ? '在画，十几秒…' : 'AI 配图'}
                </button>
                <button
                  className="dm-btn dm-btn-s"
                  onClick={() => act('confirm', '确认好了，可以复制、发布了')}
                  disabled={!!busy || c.flagged.length > 0 || waiting}
                >
                  <Check size={14} />
                  确认
                </button>
              </>
            )}
            {c.exportable && (
              <button className="dm-btn dm-btn-l dm-btn-s" onClick={copyAll} disabled={!!busy}>
                <Copy size={14} />
                复制全文
              </button>
            )}
            {c.status === 'confirmed' && (
              <button
                className="dm-btn dm-btn-s"
                onClick={() => act('publish', '已发布，居民在周边好店能看到了')}
                disabled={!!busy}
              >
                <Store size={14} />
                发布到周边好店
              </button>
            )}
            {c.status === 'published' && !c.pushed_at && (
              <button className="dm-btn dm-btn-s" onClick={push} disabled={!!busy}>
                <Send size={14} />
                推给居民
              </button>
            )}
            {c.status === 'published' && (
              <button
                className="dm-btn dm-btn-l dm-btn-s"
                onClick={() => act('withdraw', '已下架，居民看不到了')}
                disabled={!!busy}
              >
                <Undo2 size={14} />
                下架
              </button>
            )}
            {c.status !== 'draft' && (
              <button className="dm-btn dm-btn-l dm-btn-s" onClick={duplicate} disabled={!!busy}>
                <CopyPlus size={14} />
                复制一份改
              </button>
            )}
          </>
        )}
      </footer>
    </section>
  );
}

/** 抖音脚本：一行一个镜头，左边秒数 */
function Shots({ c }: { c: Content }) {
  const total = c.shots.reduce((n, s) => n + s.seconds, 0);
  const music = c.body.match(/建议配乐\s*[：:]\s*(.+)/)?.[1];
  return (
    <div className="mk-shots">
      {c.shots.map((s) => (
        <div key={s.no} className="mk-shot">
          <span className="mk-sec">
            {s.no}
            <small>{s.seconds} 秒</small>
          </span>
          <span>
            <b>{s.line}</b>
            <small>画面：{s.scene}</small>
          </span>
        </div>
      ))}
      <p className="mk-sum">
        {c.shots.length} 个镜头，共 {total} 秒{music && ` · 建议配乐：${music}`}
      </p>
    </div>
  );
}

/** 发布以后的效果：浏览、点击、推送（B5-53） */
function Numbers({ c }: { c: Content }) {
  if (!c.stats || (c.status !== 'published' && c.status !== 'withdrawn')) return null;
  const s = c.stats;
  return (
    <div className="mk-nums">
      <span>
        <Eye size={14} />
        {s.viewers} 人看过
      </span>
      <span>
        <MousePointerClick size={14} />
        {s.clickers} 人点开
      </span>
      {c.pushed_at ? (
        <span>
          <Megaphone size={14} />
          推给 {s.pushed} 户，{s.opened} 人打开
        </span>
      ) : (
        <span className="mk-dim">没推送</span>
      )}
    </div>
  );
}
