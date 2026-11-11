import { Check, ExternalLink, FileText, MapPin, NotebookPen, Phone, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
import {
  type Application,
  BASE,
  type Detail as D,
  dayText,
  getDetail,
  getMeta,
  type Material,
  moneyText,
  putApplication,
  RESULT_TONE,
  STATUS_TONE,
} from '../api';
import { Block, Conditions, RESULT_WORD, rise } from '../parts';

/** 政策详情：条件逐条比对（B3-45）、材料清单（B4-38）、怎么办、原文与巡检（B3-48）、帮我填表（B4-39）、记录申请（B5-44）。 */
export default function Detail() {
  const { code = '' } = useParams();
  const [proxy, setProxy] = useState(false);
  const [data, reload, error] = useLoad(() => getDetail(code, proxy), [code, proxy]);
  const [editing, setEditing] = useState(false);
  return (
    <div className="r-page po-page">
      <NavBar title="政策详情" />
      <div className="r-scroll po-scroll po-has-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <Body p={data} proxy={proxy} setProxy={setProxy} reload={reload} />
        )}
      </div>
      {data && (
        <div className="po-bar">
          <Button kind="ghost" onClick={() => setEditing(true)}>
            <NotebookPen size={18} />
            {data.application ? '更新进度' : '记录申请'}
          </Button>
          {data.form ? (
            <Link to={`${BASE}/p/${code}/form`} className="r-btn po-bar-main">
              <FileText size={18} />
              帮我填表
            </Link>
          ) : (
            <a className="r-btn po-bar-main" href={data.url} target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              看原文
            </a>
          )}
        </div>
      )}
      {data && editing && (
        <ApplySheet
          p={data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Body({
  p,
  proxy,
  setProxy,
  reload,
}: {
  p: D;
  proxy: boolean;
  setProxy: (v: boolean) => void;
  reload: () => void;
}) {
  const r = p.match.result;
  const offline = p.status !== '上架';
  return (
    <>
      <div className="po-head po-in" style={rise(0)}>
        <div className="po-head-k">
          <Pill tone={offline ? 'red' : RESULT_TONE[r]}>{offline ? '已下架' : RESULT_WORD[r]}</Pill>
          <span>
            {p.topic} · {p.region}
          </span>
        </div>
        <h2>{p.name}</h2>
        <div className="po-head-m">{moneyText(p)}</div>
        <p>{p.summary}</p>
      </div>
      {p.application && (
        <Link to={`${BASE}/apply`} className="po-tip blue po-in" style={rise(1)}>
          我的申请：{p.application.status}
          {p.application.remind_on ? ` · ${dayText(p.application.remind_on)}提醒` : ''}
          <span>全部申请</span>
        </Link>
      )}
      <Block title="能领什么" i={2}>
        <p className="po-text">{p.benefit}</p>
        {p.time_limit && <p className="po-sub">办理时限：{p.time_limit}</p>}
        {p.exclusive && <p className="po-sub">不能同时享受：{p.exclusive}</p>}
      </Block>
      <Block title="对照条件" i={3}>
        {p.match.rows.length ? (
          <Conditions rows={p.match.rows} />
        ) : (
          <p className="po-sub">这条政策的条件没法自动比对，请看下面的原文条件自己对照。</p>
        )}
        {p.match.missing.length > 0 && (
          <Link to={`${BASE}/consent?f=${encodeURIComponent(p.match.missing[0])}`} className="po-fill">
            补上「{p.match.missing.join('」「')}」再看看
          </Link>
        )}
        <details className="po-orig">
          <summary>原文写的申请条件</summary>
          <p>{p.eligibility}</p>
        </details>
        {r === '符合' && (
          <p className="po-warn">
            <ShieldAlert size={16} />
            原文可能还有没法自动比对的条件，请对照上面的原文，能不能领以窗口审核为准。
          </p>
        )}
      </Block>
      <Materials p={p} proxy={proxy} setProxy={setProxy} reload={reload} />
      <Block title="去哪办" i={5}>
        {p.channels.map((c) => (
          <div key={c.name} className="po-ch">
            <span className={`po-ch-k ${c.mode === '线上' ? 'on' : ''}`}>{c.mode}</span>
            <div>
              <b>{c.name}</b>
              {c.address &&
                (c.address.startsWith('http') ? (
                  <a href={c.address} target="_blank" rel="noreferrer">
                    {c.address}
                  </a>
                ) : (
                  <small>
                    <MapPin size={13} /> {c.address}
                  </small>
                ))}
              {c.phone && <small className="po-ch-ph">电话 {c.phone}</small>}
            </div>
            {c.phone && (
              <a className="po-ch-tel" href={`tel:${c.phone}`} aria-label={`打电话 ${c.phone}`}>
                <Phone size={17} />
              </a>
            )}
          </div>
        ))}
      </Block>
      <Block title="原文" i={6}>
        <p className="po-src">
          {p.issuer}
          {p.doc_no ? ` · ${p.doc_no}` : ''}
          <br />
          {p.effective_from} 起施行{p.effective_to ? `，${p.effective_to} 失效` : '，长期有效'}
        </p>
        <a className="po-link" href={p.url} target="_blank" rel="noreferrer">
          打开政府网站原文 <ExternalLink size={14} />
        </a>
        <p className="po-sub">
          {p.link
            ? `${dayText(p.link.checked_at.slice(0, 10))}检查过原文链接：${p.link.result}`
            : '原文链接每周自动检查一次'}
          {p.review.startsWith('〔演示〕') ? '。本条是演示数据，尚未经街道核对' : ''}
        </p>
      </Block>
      <p className="po-foot-note">以上由社区按原文整理，可能有遗漏，办理前请以原文和窗口说法为准。</p>
    </>
  );
}

const NEED_ORDER: Material['need'][] = ['要', '看情况', '不要'];

/** 材料清单：按我的情况列，准备好一项勾一项（记在「我的申请」里，下次打开还在） */
function Materials({
  p,
  proxy,
  setProxy,
  reload,
}: {
  p: D;
  proxy: boolean;
  setProxy: (v: boolean) => void;
  reload: () => void;
}) {
  const toast = useToast();
  const [ready, setReady] = useState<string[]>(p.application?.ready ?? []);
  if (!p.materials.length)
    return (
      <Block title="要带的材料" i={4}>
        <p className="po-sub">原文没有列材料，办理前打个电话问一下窗口。</p>
      </Block>
    );
  const offline = p.status !== '上架' && !p.application;
  const tick = (name: string) => {
    if (offline) return;
    const next = ready.includes(name) ? ready.filter((x) => x !== name) : [...ready, name];
    setReady(next);
    const app = p.application;
    putApplication(p.code, {
      status: app?.status ?? '准备材料',
      note: app?.note ?? '',
      remind_on: app?.remind_on ?? '',
      ready: next,
    }).then(
      () => {
        if (!app) {
          toast('已记进「我的申请」，下次打开还在');
          reload();
        }
      },
      (e: Error) => {
        setReady(ready);
        toast(e.message, 'err');
      },
    );
  };
  const sorted = [...p.materials].sort((a, b) => NEED_ORDER.indexOf(a.need) - NEED_ORDER.indexOf(b.need));
  const hasProxy = p.materials.some((m) => m.needed_when.includes('代办'));
  return (
    <Block
      title="要带的材料"
      i={4}
      extra={
        <small className="po-blk-x">
          {ready.length}/{p.materials.filter((m) => m.need !== '不要').length} 已备好
        </small>
      }
    >
      {hasProxy && (
        <div className="po-mini-seg">
          <button type="button" aria-pressed={!proxy} onClick={() => setProxy(false)}>
            本人去办
          </button>
          <button type="button" aria-pressed={proxy} onClick={() => setProxy(true)}>
            请人代办
          </button>
        </div>
      )}
      {sorted.map((m) => {
        const on = ready.includes(m.name);
        return (
          <button
            type="button"
            key={m.name}
            className={`po-mat ${m.need === '不要' ? 'skip' : ''}${on ? ' on' : ''}`}
            onClick={() => tick(m.name)}
            aria-pressed={on}
          >
            <i className="po-check">{on && <Check size={14} strokeWidth={3} />}</i>
            <span>
              <b>{m.name}</b>
              <small>
                {[/^\d+$/.test(m.copies) ? `${m.copies} 份` : m.copies, m.note].filter(Boolean).join('；')}
                {m.need !== '要' && (
                  <em className={m.need === '不要' ? 'no' : 'q'}>
                    {m.need === '不要' ? '不用带' : '看情况'}
                    {m.why ? `：${m.why}` : ''}
                  </em>
                )}
              </small>
            </span>
          </button>
        );
      })}
    </Block>
  );
}

/** 记录申请 / 更新进度：状态、备注、提醒日期（到那天 9 点发站内信） */
function ApplySheet({ p, onClose, onSaved }: { p: D; onClose: () => void; onSaved: (a: Application) => void }) {
  const toast = useToast();
  const [meta] = useLoad(getMeta);
  const app = p.application;
  const [status, setStatus] = useState(app?.status ?? '准备材料');
  const [note, setNote] = useState(app?.note ?? '');
  const [remind, setRemind] = useState(app?.remind_on ?? '');
  const [busy, setBusy] = useState(false);
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const save = () => {
    setBusy(true);
    putApplication(p.code, { status, note, remind_on: remind, ready: app?.ready ?? [] }).then(
      (a) => {
        toast(remind ? `记好了，${dayText(remind)}上午提醒您` : '记好了');
        onSaved(a);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="po-sheet-wrap">
      <button type="button" className="po-mask" aria-label="关闭" onClick={onClose} />
      <div className="po-sheet" role="dialog" aria-label="记录申请">
        <i className="po-grab" />
        <h3>{app ? '更新申请进度' : '记录申请'}</h3>
        <p className="po-sub">{p.name}。进度由您自己记，平台不对接政府系统、不替您提交。</p>
        <div className="po-opts po-status">
          {(meta?.application_status ?? ['准备材料', '已提交', '审核中', '已通过', '未通过']).map((s) => (
            <button
              type="button"
              key={s}
              className={`${status === s ? 'on' : ''} t-${STATUS_TONE[s]}`}
              onClick={() => setStatus(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <label className="po-input">
          <span>提醒我</span>
          <input type="date" min={today} value={remind} onChange={(e) => setRemind(e.target.value)} />
        </label>
        <label className="po-input">
          <span>备注</span>
          <input
            maxLength={200}
            placeholder="如：11 月 4 日交到社区"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Button block loading={busy} onClick={save}>
          保存
        </Button>
      </div>
    </div>
  );
}
