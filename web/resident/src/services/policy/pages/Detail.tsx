import { CalendarPlus, Check, ExternalLink, FileText, NotebookPen, Phone, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AppleDisclosure,
  Button,
  Emoji,
  ErrorState,
  Pill,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { AppleDatePicker } from '../../../components/ApplePickers';
import { askButler, sendToFamilyPlan } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader } from '../../bills/BillsUi';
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
  const navigate = useNavigate();
  const [proxy, setProxy] = useState(false);
  const [result, reload, error] = useLoad(
    async () => ({ code, proxy, detail: await getDetail(code, proxy) }),
    [code, proxy],
  );
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ detail: D; application: Application }>();
  const toast = useToast();
  // 本人/代办切换后，过期的材料清单不能再写。材料与进度共用服务端最后确认的同一份申请。
  const detail = !error && result?.code === code && result.proxy === proxy ? result.detail : undefined;
  const data = detail && saved?.detail === detail ? { ...detail, application: saved.application } : detail;
  const tick = async (name: string) => {
    if (!detail || !data || saving || editing) return;
    const app = data.application;
    if (data.status !== '上架' && !app) return;
    const ready = app?.ready ?? [];
    setSaving(true);
    try {
      const application = await putApplication(code, {
        status: app?.status ?? '准备材料',
        note: app?.note ?? '',
        remind_on: app?.remind_on ?? '',
        ready: ready.includes(name) ? ready.filter((x) => x !== name) : [...ready, name],
      });
      setSaved({ detail, application });
      if (!app) toast('已记进「我的申请」，下次打开还在');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="r-page bl-page po-page">
      <BillsHeader
        title="政策详情"
        right={
          data && (
            <BillsGlassMenu
              ariaLabel="政策更多操作"
              items={[
                {
                  key: 'ai',
                  label: '问 AI 管家解读政策',
                  icon: <Sparkles size={16} strokeWidth={2} />,
                  onClick: () =>
                    askButler(navigate, {
                      prompt: `帮我用大白话解读「${data.name}」，补贴/待遇是：${data.benefit || '见详情'}；需要准备的材料有：${data.materials.map((m) => m.name).join('、') || '暂无'}。我最容易漏掉什么？`,
                      source: { kind: 'link', label: '政务大厅', to: `${BASE}/policy/${code}` },
                    }),
                },
                {
                  key: 'plan',
                  label: '申报提醒进家庭规划',
                  icon: <CalendarPlus size={16} strokeWidth={2} />,
                  onClick: () =>
                    sendToFamilyPlan(navigate, {
                      title: `办理政策 · ${data.name}`,
                      planOn: data.application?.remind_on || undefined,
                      content: `待准备材料：${data.materials.map((m) => m.name).join('、') || '请对照详情清单准备'}。${data.time_limit ? `办理时限：${data.time_limit}` : ''}`,
                      source: { kind: 'link', label: '政务大厅', to: `${BASE}/policy/${code}` },
                    }),
                },
              ]}
            />
          )
        }
      />
      <div className="r-scroll po-scroll po-has-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <DetailSkeleton />
        ) : (
          <Body p={data} proxy={proxy} setProxy={setProxy} saving={saving || editing} onTick={tick} />
        )}
      </div>
      {data && (
        <div className="po-bar">
          <Button kind="ghost" disabled={saving} onClick={() => setEditing(true)}>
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
      {data && detail && editing && (
        <ApplySheet
          p={data}
          onClose={() => setEditing(false)}
          onSaved={(application) => {
            setSaved({ detail, application });
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

/** 详情还没回来：头卡（结果胶囊 + 主题地区、两行政策名、金额、两行简介）+「能领什么」几行正文 +「对照条件」逐条（圆标 + 条件 + 我的情况） */
function DetailSkeleton() {
  return (
    <Skeleton>
      <div className="po-head">
        <div className="po-head-k">
          <Sk w={76} h={22} r={11} />
          <Sk w={84} h={13} r={5} />
        </div>
        <SkText widths={['88%', '42%']} size={23} gap={8} style={{ marginTop: 14 }} />
        <Sk w={120} h={17} r={6} style={{ margin: '10px 0 4px' }} />
        <SkText widths={['94%', '56%']} size={15} gap={8} style={{ marginTop: 10 }} />
      </div>
      <section className="po-blk">
        <h3>能领什么</h3>
        <SkText widths={['96%', '90%', '94%', '88%', '62%']} size={15} gap={10} style={{ paddingTop: 4 }} />
        <Sk w="80%" h={13} r={5} style={{ marginTop: 14 }} />
      </section>
      <section className="po-blk">
        <h3>对照条件</h3>
        {['40%', '52%', '34%'].map((w) => (
          <div key={w} className="po-cond">
            <Sk w={22} h={22} r="50%" />
            <SkText widths={[w, '58%']} size={14} gap={8} style={{ flex: 1, paddingTop: 2 }} />
          </div>
        ))}
      </section>
    </Skeleton>
  );
}

function Body({
  p,
  proxy,
  setProxy,
  saving,
  onTick,
}: {
  p: D;
  proxy: boolean;
  setProxy: (v: boolean) => void;
  saving: boolean;
  onTick: (name: string) => void;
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
          本人记录：{p.application.status}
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
        <AppleDisclosure title="原文写的申请条件" compact className="po-orig">
          <p>{p.eligibility}</p>
        </AppleDisclosure>
        {r === '符合' && (
          <p className="po-warn">
            <Emoji e="⚠️" size={17} />
            原文可能还有没法自动比对的条件，请对照上面的原文，能不能领以窗口审核为准。
          </p>
        )}
      </Block>
      <Materials p={p} proxy={proxy} setProxy={setProxy} saving={saving} onTick={onTick} />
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
                    <Emoji e="📍" size={14} /> {c.address}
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
  saving,
  onTick,
}: {
  p: D;
  proxy: boolean;
  setProxy: (v: boolean) => void;
  saving: boolean;
  onTick: (name: string) => void;
}) {
  const ready = p.application?.ready ?? [];
  if (!p.materials.length)
    return (
      <Block title="要带的材料" i={4}>
        <p className="po-sub">原文没有列材料，办理前打个电话问一下窗口。</p>
      </Block>
    );
  const offline = p.status !== '上架' && !p.application;
  const needed = p.materials.filter((m) => m.need !== '不要');
  const sorted = [...p.materials].sort((a, b) => NEED_ORDER.indexOf(a.need) - NEED_ORDER.indexOf(b.need));
  const hasProxy = p.materials.some((m) => m.needed_when.includes('代办'));
  return (
    <Block
      title="要带的材料"
      i={4}
      extra={
        <small className="po-blk-x">
          {needed.filter((m) => ready.includes(m.name)).length}/{needed.length} 已备好
        </small>
      }
    >
      {hasProxy && (
        <div className="po-mini-seg">
          <button type="button" disabled={saving} aria-pressed={!proxy} onClick={() => setProxy(false)}>
            本人去办
          </button>
          <button type="button" disabled={saving} aria-pressed={proxy} onClick={() => setProxy(true)}>
            请人代办
          </button>
        </div>
      )}
      {sorted.map((m) => {
        const on = m.need !== '不要' && ready.includes(m.name);
        const isPhoto = /照片|寸照|证件照/.test(`${m.name} ${m.note}`);
        return (
          <div key={m.name} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button
              type="button"
              className={`po-mat ${m.need === '不要' ? 'skip' : ''}${on ? ' on' : ''}`}
              disabled={saving || offline || m.need === '不要'}
              onClick={() => onTick(m.name)}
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
            {isPhoto && m.need !== '不要' && (
              <Link
                to="/s/idphoto/"
                className="src-badge is-link"
                style={{ alignSelf: 'flex-start', marginLeft: 32, height: 26, padding: '0 10px' }}
              >
                去拍证件照 ↗
              </Link>
            )}
          </div>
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
      <button type="button" className="po-mask" aria-label="关闭" disabled={busy} onClick={onClose} />
      <div className="po-sheet" role="dialog" aria-label="记录申请">
        <i className="po-grab" />
        <h3>{app ? '更新申请进度' : '记录申请'}</h3>
        <p className="po-sub">{p.name}。这里保存的是本人记录，平台不对接政府系统、不替您提交。</p>
        {status !== '准备材料' && (
          <p className="po-sub">请按办理方的回执或答复更新。备注可写收到回执的日期，请不要填写证件号码。</p>
        )}
        <div className="po-opts po-status">
          {(meta?.application_status ?? ['准备材料', '已提交', '审核中', '已通过', '未通过']).map((s) => (
            <button
              type="button"
              key={s}
              className={`${status === s ? 'on' : ''} t-${STATUS_TONE[s]}`}
              disabled={busy}
              onClick={() => setStatus(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="po-input">
          <span>提醒我</span>
          <AppleDatePicker
            disabled={busy}
            min={today}
            value={remind}
            onChange={setRemind}
            placeholder="选择提醒日期"
            ariaLabel="提醒我"
          />
        </div>
        <label className="po-input">
          <span>备注</span>
          <input
            disabled={busy}
            maxLength={200}
            placeholder={status === '准备材料' ? '如：还缺一张复印件' : '如：11 月 4 日收到办理回执'}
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
