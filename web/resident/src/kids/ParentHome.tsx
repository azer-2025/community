import { ChevronRight, Clock, Lock, Plus, ShieldCheck, Smartphone } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppleDisclosure, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../components';
import { BillsHeader, BillsSheet } from '../services/bills/BillsUi';
import '../services/bills/bills.css';
import './kids-apple.css';
import { useSession } from '../shell/session';
import { type KidChild, myChildren, startKidsMode } from './api';

const AV_TONES = [
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#E6F4E1', fg: '#1F5E34' },
  { bg: '#EFE7FA', fg: '#5B3A9E' },
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#FCE8D8', fg: '#8A4B24' },
] as const;

function avTone(name: string) {
  let v = 0;
  for (const c of name) v = (v * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return AV_TONES[v % AV_TONES.length];
}

interface Props {
  title: string;
  /** 服务入口，开启儿童模式后回到这里 */
  home: string;
  icon: ReactNode;
  headline: string;
  intro: string;
  points: { icon: ReactNode; text: string }[];
  /** 「看记录」按钮的字和地址 */
  recordsLabel: string;
  recordsPath: (childId: number) => string;
}

/**
 * 家长（不在儿童模式）打开作文批改 / 口语练习看到的统一「家长控制台」页面。
 */
export function ParentHome(p: Props) {
  const navigate = useNavigate();
  const toast = useToast();
  const { enterKids } = useSession();
  const [data, reload, error] = useLoad(myChildren);
  const [confirmChild, setConfirmChild] = useState<KidChild | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (!confirmChild || pin.length < 4) return;
    setBusy(true);
    try {
      const r = await startKidsMode(confirmChild.id, pin);
      enterKids(r.token);
      setPin('');
      navigate(p.home, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page bl-page kd-apple">
      <BillsHeader
        title={p.title}
        right={
          <Link to="/s/study/new" className="bl-circle-btn" aria-label="添加孩子档案">
            <Plus size={20} strokeWidth={2.2} />
          </Link>
        }
      />

      <div className="r-scroll">
        <div className="kd-a-wrap">
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !data ? (
            <ParentSkeleton />
          ) : (
            <section className="kd-a-in" style={{ '--i': 0 } as CSSProperties}>
              <div className="kd-a-sec-head" style={{ marginBottom: 10 }}>
                <h2>我的孩子</h2>
                <Link to="/s/study/new" className="kd-a-add-pill">
                  <Plus size={14} strokeWidth={2.4} />
                  添加档案
                </Link>
              </div>

              {data.children.length === 0 ? (
                <div className="kd-a-empty">
                  {p.icon}
                  <b>还没有孩子档案</b>
                  <p>先在「成长伙伴」里给孩子建档案，就能在这台手机上开启儿童模式。</p>
                  <Link to="/s/study/new" className="kd-a-btn-primary" style={{ paddingInline: 22 }}>
                    <Plus size={16} strokeWidth={2.4} />
                    去成长伙伴建档案
                  </Link>
                </div>
              ) : (
                <div className="kd-a-cards">
                  {data.children.map((c) => {
                    const tone = avTone(c.nickname);
                    return (
                      <article key={c.id} className="kd-a-student">
                        <div className="kd-a-student-top">
                          <span className="kd-a-av" style={{ background: tone.bg, color: tone.fg }}>
                            {c.nickname.slice(0, 1)}
                          </span>
                          <div className="kd-a-student-info">
                            <strong>{c.nickname}</strong>
                            <small>{c.grade} · 共用每日学习时长</small>
                          </div>
                          <span className="kd-a-quota">
                            <Clock size={12} strokeWidth={2.3} />
                            {c.daily_minutes} 分钟/天
                          </span>
                        </div>
                        <div className="kd-a-btns">
                          <Link to={p.recordsPath(c.id)} className="kd-a-btn-primary">
                            {p.recordsLabel}
                            <ChevronRight size={16} strokeWidth={2.3} />
                          </Link>
                          <button type="button" className="kd-a-btn-ghost" onClick={() => setConfirmChild(c)}>
                            <Smartphone size={15} strokeWidth={2.2} />
                            开启儿童模式
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ② 3 格安全护栏徽章条 */}
          <section className="kd-a-in" style={{ '--i': 1 } as CSSProperties}>
            <div className="kd-a-sec-head" style={{ marginBottom: 10 }}>
              <h2>安全护栏</h2>
            </div>
            <div className="kd-a-guard">
              <div className="kd-a-guard-tile">
                <span className="kd-a-guard-ic is-green" aria-hidden="true">
                  <Lock size={15} strokeWidth={2.3} />
                </span>
                <b>独立围栏</b>
                <small>仅限儿童学习服务</small>
              </div>
              <div className="kd-a-guard-tile">
                <span className="kd-a-guard-ic is-amber" aria-hidden="true">
                  <Clock size={15} strokeWidth={2.3} />
                </span>
                <b>共享时长</b>
                <small>与成长伙伴共用</small>
              </div>
              <div className="kd-a-guard-tile">
                <span className="kd-a-guard-ic is-blue" aria-hidden="true">
                  <ShieldCheck size={15} strokeWidth={2.3} />
                </span>
                <b>隐私守护</b>
                <small>家长随时查看记录</small>
              </div>
            </div>
          </section>

          {/* ③ 可展开服务说明折卡 */}
          <AppleDisclosure
            title={p.headline}
            subtitle="查看使用说明与安全细则"
            icon={p.icon}
            rawIcon
            className="kd-a-in"
            style={{ '--i': 2 } as CSSProperties}
          >
            <div className="kd-a-fold-body">
              <p className="kd-a-fold-intro">{p.intro}</p>
              <ul className="kd-a-fold-list">
                {p.points.map((x) => (
                  <li key={x.text}>
                    {x.icon}
                    <span>{x.text}</span>
                  </li>
                ))}
                <li>
                  <Emoji e="📱" size={16} />
                  <span>孩子在儿童模式下使用，和成长伙伴共用每天的时长；您在这里看孩子的记录</span>
                </li>
              </ul>
            </div>
          </AppleDisclosure>
        </div>
      </div>

      {/* ④ 开启儿童模式底部确认面板 */}
      <BillsSheet
        open={!!confirmChild}
        title={`为「${confirmChild?.nickname ?? ''}」开启儿童模式`}
        subtitle="请设置 4–6 位家长临时密码"
        onClose={() => {
          if (busy) return;
          setConfirmChild(null);
          setPin('');
        }}
      >
        <div className="kd-a-sheet">
          <span className="kd-a-sheet-ic" aria-hidden="true">
            <Lock size={24} strokeWidth={2.2} />
          </span>
          <p>开启后，这台手机只能使用儿童服务。请先设置一个 4–6 位数字临时密码，退出儿童模式时再次输入即可解除。</p>
          <input
            className="kw-code-input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="设置 4–6 位数字密码"
            aria-label="设置临时密码"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
          <div className="kd-a-sheet-btns">
            <button
              type="button"
              className="kd-a-btn-ghost"
              disabled={busy}
              onClick={() => {
                setConfirmChild(null);
                setPin('');
              }}
            >
              再想想
            </button>
            <button
              type="button"
              className="kd-a-btn-primary"
              disabled={busy || pin.length < 4}
              onClick={() => void start()}
            >
              {busy ? '开启中…' : '确认开启'}
            </button>
          </div>
        </div>
      </BillsSheet>
    </div>
  );
}

function ParentSkeleton() {
  return (
    <Skeleton>
      <div className="kd-a-sec-head" style={{ marginBottom: 10 }}>
        <Sk w={76} h={20} r={6} />
        <Sk w={84} h={28} r={999} />
      </div>
      <div className="kd-a-student">
        <div className="kd-a-student-top">
          <Sk w={48} h={48} r={16} />
          <div style={{ flex: 1, display: 'grid', gap: 6 }}>
            <Sk w={72} h={18} r={6} />
            <Sk w={132} h={13} r={5} />
          </div>
          <Sk w={74} h={24} r={999} />
        </div>
        <div className="kd-a-btns">
          <Sk w="100%" h={44} r={999} />
          <Sk w="100%" h={44} r={999} />
        </div>
      </div>
    </Skeleton>
  );
}
