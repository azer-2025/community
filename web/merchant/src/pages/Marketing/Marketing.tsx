import { Pencil, Sparkles, TriangleAlert } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { Channel, Content, Flag, MarketingMeta } from '../../api/marketing';
import { Badge, Empty, Loading, PageHead, Segmented, useLoad, useToast } from '../../components';
import './marketing.css';

const AI_LINE = '（内容由 AI 生成）'; // docs/rules/ai_label.md：营销文案文末一行

/** 营销内容（B2-58、B2-59）：选渠道、商品，写这次推什么 → 一次出 3 稿；违禁词标红，改稿时实时再查。 */
export default function Marketing() {
  const toast = useToast();
  const [meta] = useLoad(() => api<MarketingMeta>('/api/merchant/marketing/meta'));
  const [channel, setChannel] = useState<Channel>('moments');
  const [tone, setTone] = useState('亲切');
  const [storeId, setStoreId] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [promo, setPromo] = useState('');
  const [points, setPoints] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Content[]>([]);

  if (!meta) return <Loading />;
  const products = meta.products.filter((p) => storeId === null || p.store_id === storeId);
  const ready = promo.trim() || points.trim() || picked.length > 0;
  const toggle = (id: number) => setPicked((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));

  const generate = async () => {
    setBusy(true);
    try {
      setDrafts(
        await api<Content[]>('/api/merchant/marketing/generate', {
          method: 'POST',
          json: { channel, tone, promo, points, product_ids: picked, store_id: storeId },
        }),
      );
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page mk">
      <PageHead title="营销内容" sub="按渠道写宣传文案，一次出 3 稿。广告法不让用的词会标红，改掉才能发。" />
      <section className="card mk-form">
        <div className="mk-row">
          <span className="mk-label">发到哪里</span>
          <Segmented
            value={channel}
            onChange={setChannel}
            options={(Object.keys(meta.channels) as Channel[]).map((c) => ({ value: c, label: meta.channels[c] }))}
          />
        </div>
        <div className="mk-row">
          <span className="mk-label">风格</span>
          <Segmented value={tone} onChange={setTone} options={meta.tones.map((t) => ({ value: t, label: t }))} />
        </div>
        {meta.stores.length > 1 && (
          <div className="mk-row">
            <span className="mk-label">门店</span>
            <select
              className="input"
              value={storeId ?? ''}
              onChange={(e) => {
                setStoreId(e.target.value ? Number(e.target.value) : null);
                setPicked([]);
              }}
            >
              <option value="">全部门店</option>
              {meta.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {products.length > 0 && (
          <div className="mk-row top">
            <span className="mk-label">推哪些商品</span>
            <div className="chips">
              {products.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={`chip${picked.includes(p.id) ? ' on' : ''}`}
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
        <label className="mk-row top">
          <span className="mk-label">这次推什么</span>
          <textarea
            className="input"
            rows={2}
            maxLength={meta.brief_max}
            value={promo}
            onChange={(e) => setPromo(e.target.value)}
            placeholder="新品、活动、到货，写上价格和时间。如：这周起每天早上 6 点开门"
          />
        </label>
        <label className="mk-row top">
          <span className="mk-label">卖点</span>
          <textarea
            className="input"
            rows={2}
            maxLength={meta.brief_max}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
            placeholder="只写真实的。如：芝麻酱自己磨的，面是当天早上现烫"
          />
        </label>
        <p className="mk-note">文案只用你给的信息：没写的价格、地址不会编，会用〔待补：…〕标出来让你补。</p>
        <div className="mk-go">
          <button className="btn primary" onClick={generate} disabled={!ready || busy}>
            <Sparkles size={16} />
            {busy ? '正在写，几秒钟…' : `生成 ${meta.drafts} 稿`}
          </button>
        </div>
      </section>

      {drafts.length > 0 && (
        <div className="mk-drafts">
          {drafts.map((d, i) => (
            <Draft
              key={d.id}
              index={i + 1}
              draft={d}
              onSaved={(next) => setDrafts((all) => all.map((x) => (x.id === next.id ? { ...next, hint: x.hint } : x)))}
            />
          ))}
        </div>
      )}
      {drafts.length === 0 && !busy && <Empty>填好上面的内容，点「生成」，3 稿会出现在这里</Empty>}
    </div>
  );
}

/** 文字里的违禁词标红；标记来自后端 check()，按字符位置。 */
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

function Draft({ index, draft, onSaved }: { index: number; draft: Content; onSaved: (c: Content) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(draft.body);
  const [flags, setFlags] = useState(draft.flagged);
  const [saving, setSaving] = useState(false);

  // 改稿时停下 0.4 秒就再查一遍违禁词
  useEffect(() => {
    if (!editing) return;
    const t = setTimeout(() => {
      api<{ flagged: Flag[] }>('/api/merchant/marketing/check', { method: 'POST', json: { text } }).then(
        (r) => setFlags(r.flagged),
        () => {},
      );
    }, 400);
    return () => clearTimeout(t);
  }, [text, editing]);

  const save = async () => {
    setSaving(true);
    try {
      const next = await api<Content>(`/api/merchant/marketing/contents/${draft.id}`, {
        method: 'PUT',
        json: { text },
      });
      onSaved(next);
      setFlags(next.flagged);
      setEditing(false);
      toast('已保存');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const shown = editing ? flags : draft.flagged;
  return (
    <section className="card mk-draft">
      <header>
        <strong>
          第 {index} 稿 · {draft.channel_name}
        </strong>
        <Badge tone="purple">AI 生成</Badge>
        {shown.length > 0 ? (
          <Badge tone="red" dot>
            {shown.length} 处违禁词
          </Badge>
        ) : (
          <Badge tone="green" dot>
            没有违禁词
          </Badge>
        )}
      </header>
      {editing ? (
        <>
          <textarea className="input mk-edit" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          {flags.length > 0 && (
            <div className="mk-preview">
              <Marked text={text} flags={flags} />
            </div>
          )}
        </>
      ) : (
        <div className="mk-body">
          <Marked text={draft.body} flags={draft.flagged} />
          <span className="mk-ai">{AI_LINE}</span>
        </div>
      )}
      {shown.length > 0 && (
        <p className="mk-flags">
          <TriangleAlert size={15} />
          {shown.map((f) => `「${f.word}」${f.category}`).join('、')}，改掉才能发
        </p>
      )}
      {draft.hint && !editing && <p className="mk-hint">{draft.hint}</p>}
      <footer>
        {editing ? (
          <>
            <button
              className="btn"
              onClick={() => {
                setEditing(false);
                setText(draft.body);
                setFlags(draft.flagged);
              }}
              disabled={saving}
            >
              取消
            </button>
            <button className="btn primary" onClick={save} disabled={saving || !text.trim()}>
              {saving ? '保存中…' : '保存'}
            </button>
          </>
        ) : (
          <button className="btn" onClick={() => setEditing(true)}>
            <Pencil size={14} />
            改一改
          </button>
        )}
      </footer>
    </section>
  );
}
