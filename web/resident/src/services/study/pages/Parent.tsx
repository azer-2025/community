import { BarChart3, Clock, Lock, Plus, ShieldCheck, Smartphone } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppleDisclosure, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader, BillsSheet } from '../../bills/BillsUi';
import '../../bills/bills.css';
import '../../../kids/kids-apple.css';
import { useSession } from '../../../shell/session';
import { type Child, getChildren, startKidsMode } from '../api';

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

/** 家长控制台：孩子学生卡置顶 + 双并排翡翠绿/液态玻璃钮 + 底部确认面板 + 3 格安全护栏与可展开说明。 */
export default function Parent() {
  const navigate = useNavigate();
  const toast = useToast();
  const { enterKids } = useSession();
  const [data, reload, error] = useLoad(getChildren);
  const [confirmChild, setConfirmChild] = useState<Child | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (!confirmChild || pin.length < 4) return;
    setBusy(true);
    try {
      const r = await startKidsMode(confirmChild.id, pin);
      enterKids(r.token);
      setPin('');
      navigate('/', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page bl-page kd-apple">
      <BillsHeader
        title="成长伙伴"
        right={
          <Link to="/s/study/new" className="bl-circle-btn" aria-label="给孩子建档案">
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
                  <Emoji e="🎒" size={32} tile={56} color="#ffffff" />
                  <b>还没有孩子档案</b>
                  <p>建好档案后，就能在这台手机上一键开启独立的儿童学习模式。</p>
                  <Link to="/s/study/new" className="kd-a-btn-primary" style={{ paddingInline: 22 }}>
                    <Plus size={16} strokeWidth={2.4} />
                    给孩子建档案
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
                            <small>{c.grade} · 启发式辅导</small>
                          </div>
                          <span className="kd-a-quota">
                            <Clock size={12} strokeWidth={2.3} />
                            {c.daily_minutes} 分钟/天
                          </span>
                        </div>
                        <div className="kd-a-btns">
                          <Link to={`/s/study/child/${c.id}`} className="kd-a-btn-primary">
                            <BarChart3 size={16} strokeWidth={2.2} />
                            看看学习情况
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
                <b>时长管控</b>
                <small>晚 10–早 6 禁用</small>
              </div>
              <div className="kd-a-guard-tile">
                <span className="kd-a-guard-ic is-blue" aria-hidden="true">
                  <ShieldCheck size={15} strokeWidth={2.3} />
                </span>
                <b>隐私守护</b>
                <small>照片 7 天自动删</small>
              </div>
            </div>
          </section>

          {/* ③ 可展开的「了解成长伙伴」轻灰折卡 */}
          <AppleDisclosure
            title="陪孩子做作业，讲思路不给答案"
            subtitle="查看引导原则与安全细则"
            icon={<Emoji e="🎒" size={22} tile={40} color="#ffffff" />}
            rawIcon
            className="kd-a-in"
            style={{ '--i': 2 } as CSSProperties}
          >
            <div className="kd-a-fold-body">
              <p className="kd-a-fold-intro">孩子拍下不会的题，成长伙伴一步一步提问引导，让孩子自己想出来。</p>
              <ul className="kd-a-fold-list">
                <li>
                  <Emoji e="📱" size={16} />
                  <span>在孩子用的手机上开启儿童模式，首页只剩成长伙伴，别的服务都进不去</span>
                </li>
                <li>
                  <Emoji e="⏰" size={16} />
                  <span>每天能用多久由您定，晚上 10 点到早上 6 点不能用</span>
                </li>
                <li>
                  <Emoji e="🛡️" size={16} />
                  <span>只聊学习，不问孩子的姓名、学校、住址；题目照片 7 天后自动删除</span>
                </li>
              </ul>
            </div>
          </AppleDisclosure>
        </div>
      </div>

      {/* ④ 开启儿童模式底部确认面板（BillsSheet） */}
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
