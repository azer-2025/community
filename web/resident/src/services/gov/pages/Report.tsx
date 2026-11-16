import { ChevronRight, Sparkles, ThumbsUp } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Emoji,
  ErrorState,
  NavBar,
  PhotoPicker,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  usePhotoPicker,
  useToast,
} from '../../../components';
import {
  BASE,
  classify,
  getMeta,
  type Meta,
  myReports,
  publicReports,
  type Report as ReportRow,
  setMetoo,
  submitReport,
} from '../api';
import { agoText, CATEGORY_LOOK, lookOf, Seg, SK_KEYS, STATUS_TONE, tint } from '../parts';

type Tab = 'new' | 'mine' | 'all';

/** 随手拍 / 一句话报事：「我要报」写一句话、拍照、选位置和分类；「我报的」看进度；「大家报的」看邻居报的、点「我也遇到了」。 */
export default function Report() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'new';
  const go = (t: Tab) => setParams(t === 'new' ? {} : { tab: t }, { replace: true });
  return (
    <div className="r-page gv-page">
      <NavBar title="随手拍" />
      <div className="r-scroll gv-scroll">
        <div className="gv-seg-wrap">
          <Seg<Tab>
            value={tab}
            onChange={go}
            items={[
              ['new', '我要报'],
              ['mine', '我报的'],
              ['all', '大家报的'],
            ]}
          />
        </div>
        {tab === 'new' && <NewReport />}
        {tab === 'mine' && <ReportList load={myReports} empty="还没报过事。看到小区里有问题，随手拍一下" />}
        {tab === 'all' && <ReportList load={() => publicReports()} empty="最近没有邻居报事" />}
      </div>
    </div>
  );
}

function NewReport() {
  const [meta, reload, error] = useLoad(getMeta);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!meta) return <FormSkeleton />;
  return <ReportForm meta={meta} />;
}

function ReportForm({ meta }: { meta: Meta }) {
  const toast = useToast();
  const nav = useNavigate();
  const picker = usePhotoPicker(meta.limits.photos);
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [by, setBy] = useState<'ai' | 'resident'>('resident');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  const [mode, setMode] = useState<'building' | 'place'>('building');
  const [near, setNear] = useState(meta.buildings.includes(meta.my_building) ? meta.my_building : '');
  const [place, setPlace] = useState('');
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const short = text.trim().length < meta.limits.text_min;

  const guess = () => {
    setAiBusy(true);
    setAiMsg('');
    classify(text)
      .then((r) => {
        setCategory(r.category);
        setBy('ai');
        setAiMsg(`AI 觉得是「${r.category_name}」，不对可以改`);
      })
      .catch((e: Error) => setAiMsg(e.message))
      .finally(() => setAiBusy(false));
  };

  const pick = (key: string) => {
    setCategory(key);
    setBy('resident');
  };

  const submit = () => {
    if (picker.busy) return toast('照片还在传，稍等一下');
    if (short) return toast(`再多写几个字，至少 ${meta.limits.text_min} 个字`, 'err');
    if (!category) return toast('选一个分类', 'err');
    if (!near) return toast('选一下在哪', 'err');
    setBusy(true);
    submitReport({
      text: text.trim(),
      category,
      category_by: by,
      near,
      place: place.trim(),
      public: open,
      photo_file_ids: picker.ids,
    })
      .then((r) => {
        toast('报上去了，有进展会发消息给您');
        nav(`${BASE}/report/${r.id}`, { replace: true });
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };

  const where = mode === 'building' ? meta.buildings : meta.places;
  return (
    <>
      <Link to="/demo/tickets" className="gv-tip">
        <Emoji e="🔧" size={20} tile={38} color="#ff8a3d" />
        <span>
          <b>家里的水电、门窗、漏水？</b>
          <small>请走物业「报事报修」，师傅上门修；这里报的是楼道外、小区里的公共问题</small>
        </span>
        <ChevronRight size={18} className="gv-chev" />
      </Link>

      <div className="gv-card gv-form">
        <label className="gv-label" htmlFor="gv-text">
          一句话说说什么问题
        </label>
        <textarea
          id="gv-text"
          className="gv-input"
          rows={3}
          maxLength={meta.limits.text}
          placeholder="如：3 栋东边小路的路灯坏了，晚上很黑"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="gv-count">
          {text.length}/{meta.limits.text}
        </div>

        <span className="gv-label">拍张照（可以不拍）</span>
        <PhotoPicker picker={picker} hint={`拍清楚问题在哪，最多 ${meta.limits.photos} 张`} />

        <div className="gv-label-row">
          <span className="gv-label">是哪类问题</span>
          <button type="button" className="gv-ai" disabled={short || aiBusy} onClick={guess}>
            <Sparkles size={14} />
            {aiBusy ? 'AI 在看…' : 'AI 帮我判断'}
          </button>
        </div>
        {aiMsg && <p className={`gv-ai-msg${by === 'ai' && category ? '' : ' err'}`}>{aiMsg}</p>}
        <div className="gv-cats">
          {Object.entries(meta.categories).map(([k, name]) => {
            const look = lookOf(CATEGORY_LOOK, k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={category === k}
                style={tint(look.color)}
                onClick={() => pick(k)}
              >
                <Emoji e={look.emoji} size={20} />
                <span>{name}</span>
              </button>
            );
          })}
        </div>

        <div className="gv-label-row">
          <span className="gv-label">在哪</span>
          <Seg<'building' | 'place'>
            value={mode}
            onChange={setMode}
            items={[
              ['building', '几栋附近'],
              ['place', '常去的地方'],
            ]}
          />
        </div>
        <div className="gv-chips">
          {where.map((w) => (
            <button key={w} type="button" aria-pressed={near === w} onClick={() => setNear(w)}>
              {w}
            </button>
          ))}
        </div>
        <input
          className="gv-input gv-line"
          maxLength={meta.limits.place}
          placeholder="再说具体点（可不填），如：东侧路口、2 单元门口"
          value={place}
          onChange={(e) => setPlace(e.target.value)}
        />

        <label className="gv-check">
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
          <span>
            公开到「大家报的」
            <small>只显示您住几栋，不显示名字和门牌；噪音这类不想公开的可以勾掉</small>
          </span>
        </label>
      </div>

      <p className="gv-note">社区工作人员 {meta.accept_within_hours} 小时内受理，处理进展会发到「消息」里。</p>
      <div className="gv-actions">
        <Button block loading={busy} disabled={picker.busy} onClick={submit}>
          报上去
        </Button>
      </div>
    </>
  );
}

function ReportList({ load, empty }: { load: () => Promise<ReportRow[]>; empty: string }) {
  const [rows, reload, error] = useLoad(load);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!rows) return <ReportCardsSkeleton />;
  if (rows.length === 0) return <p className="gv-empty">{empty}</p>;
  return (
    <div className="gv-stack">
      {rows.map((r, i) => (
        <ReportCard key={r.id} r={r} i={i} />
      ))}
    </div>
  );
}

/** 报事卡：左边分类 emoji 方块；一句话、在哪、谁报的；右上进度；底下照片和「我也遇到了」 */
export function ReportCard({ r, i }: { r: ReportRow; i: number }) {
  const toast = useToast();
  const [me, setMe] = useState({ on: r.metoo, n: r.metoo_count });
  const [busy, setBusy] = useState(false);
  const look = lookOf(CATEGORY_LOOK, r.category);
  const toggle = () => {
    setBusy(true);
    setMetoo(r.id, !me.on)
      .then((x) => setMe({ on: x.metoo, n: x.metoo_count }))
      .catch((err: Error) => toast(err.message, 'err'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="gv-rc" style={{ ...tint(look.color), '--i': Math.min(i, 8) } as CSSProperties}>
      <Link to={`${BASE}/report/${r.id}`} className="gv-rc-main">
        <Emoji e={look.emoji} size={24} tile={46} color={look.color} />
        <div className="gv-rc-tx">
          <div className="gv-rc-top">
            <small>{r.category_name}</small>
            <em className={`gv-tag ${STATUS_TONE[r.status]}`}>{r.status_name}</em>
          </div>
          <p>{r.text}</p>
          <small className="gv-rc-meta">
            📍 {r.where} · {r.mine ? '我' : r.who} · {agoText(r.created_at)}
            {r.mine && !r.public && ' · 不公开'}
          </small>
        </div>
      </Link>
      {(r.photos.length > 0 || !r.mine) && (
        <div className="gv-rc-foot">
          <div className="gv-thumbs">
            {r.photos.map((p) => (
              <img key={p.id} src={p.thumb} alt="" loading="lazy" />
            ))}
          </div>
          {!r.mine && r.status !== 'done' && (
            <button type="button" className={`gv-metoo${me.on ? ' on' : ''}`} disabled={busy} onClick={toggle}>
              <ThumbsUp size={14} />
              我也遇到了{me.n > 0 && ` ${me.n}`}
            </button>
          )}
          {!r.mine && r.status === 'done' && me.n > 0 && <span className="gv-metoo-n">{me.n} 位邻居也遇到过</span>}
        </div>
      )}
    </div>
  );
}

/** 报事卡的骨架：emoji 方块、分类和进度一行、一句话两行、地点一行 */
export function ReportCardsSkeleton() {
  return (
    <Skeleton className="gv-stack">
      {[0, 1, 2].map((i) => (
        <div key={i} className="gv-rc">
          <div className="gv-rc-main">
            <Sk w={46} h={46} r={14} />
            <div className="gv-rc-tx">
              <div className="gv-rc-top">
                <Sk w={60} h={12} />
                <Sk w={48} h={20} r={10} />
              </div>
              <SkText widths={[i === 1 ? '72%' : '94%', '60%']} size={15} gap={8} />
              <Sk w={170} h={12} style={{ marginTop: 8 }} />
            </div>
          </div>
        </div>
      ))}
    </Skeleton>
  );
}

/** 表单骨架：提示条、描述框、照片格、分类格子 */
function FormSkeleton() {
  return (
    <Skeleton>
      <div className="gv-tip">
        <Sk w={38} h={38} r={12} />
        <SkText widths={['60%', '92%']} size={13} />
      </div>
      <div className="gv-card gv-form">
        <Sk w={120} h={14} />
        <Sk w="100%" h={84} r={12} style={{ marginTop: 10 }} />
        <Sk w={110} h={14} style={{ marginTop: 18 }} />
        <Sk w={76} h={76} r={12} style={{ marginTop: 10 }} />
        <Sk w={90} h={14} style={{ marginTop: 18 }} />
        <div className="gv-cats">
          {SK_KEYS.slice(0, 9).map((k) => (
            <Sk key={k} w="100%" h={60} r={14} />
          ))}
        </div>
      </div>
    </Skeleton>
  );
}
