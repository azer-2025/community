import { Plus, QrCode } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { BarChart } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { KV, ListPage, Meter, Section, Status, type StatusMap, Tag, Timeline, yuan } from '../kit';
import { type Ev, FormButton, pct, ReasonButton, timeline, useAct } from '../live';

export interface GrowthOptions {
  kinds: Record<string, { name: string; online: boolean }>;
  payee_kinds: Record<string, string>;
  kind_payee: Record<string, string>;
  status: Record<string, string>;
  funnel: Record<string, string>;
  reward: number;
  window_days: number;
  verify_days: number;
  fraud_max: number;
  communities: { id: number; name: string; households: number }[];
  providers: { id: number; name: string; communities: number[] }[];
}
interface Stats {
  scans: number;
  signups: number;
  valid: number;
  suspect: number;
  first_orders: number;
  rewarded: number;
  reward: number;
}
interface Code {
  id: number;
  code: string;
  kind: string;
  kind_name: string;
  online: boolean;
  community: string;
  community_id: number;
  owner: string;
  payee_kind: string;
  payee: string;
  cost: number;
  status: string;
  note: string;
  created_at: string;
  paused_at: string | null;
  stats: Stats;
  /** 开码以来 */
  all: Stats;
  cac: number | null;
}
interface ResidentRow {
  id: number;
  no: string;
  name: string;
  house: string;
  stage: string;
  suspect: string;
  valid: boolean;
  rewarded: boolean;
  registered_at: string;
}
interface Detail extends Omit<Code, 'stats' | 'all'> {
  stats_30: Stats;
  stats_all: Stats;
  daily: { day: string; scans: number; signups: number }[];
  residents: ResidentRow[];
  events: Ev[];
}

const STATUS: StatusMap = { on: ['投放中', 'ok'], paused: ['已停用', 'dim'] };

/** 推广渠道：每个小区每种推广方式一张渠道码，居民扫码注册记到渠道名下（只认第一次扫的码）。
 *  拉新奖励口径、防刷都在后端算，奖励按月进物业 / 推广渠道分润单。 */
export default function Channels() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<GrowthOptions>('/api/growth/options'));
  const list = useLoad(() => api<{ start: string; end: string; rows: Code[] }>('/api/growth/channels'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data.rows;
  const sum = (k: keyof Stats) => rows.reduce((s, r) => s + (r.stats[k] ?? 0), 0);
  const cost = rows.reduce((s, r) => s + r.cost, 0);
  const allValid = rows.reduce((s, r) => s + r.all.valid, 0);
  const allReward = rows.reduce((s, r) => s + r.all.reward, 0);

  return (
    <>
      <ListPage
        title="推广渠道"
        live
        sub={`居民扫码注册记到渠道名下；${o.verify_days} 天内实名、${o.window_days} 天内完成首单才算有效拉新，每人 ${yuan(o.reward)}，物业的进物业分润单，网格站、服务商的出推广渠道分润单。表里扫码、注册、首单是近 30 天的`}
        actions={<NewCode o={o} done={list.reload} />}
        stats={[
          {
            label: '近 30 天扫码',
            value: sum('scans').toLocaleString('zh-CN'),
            unit: '次',
            foot: `${rows.filter((r) => r.status === 'on').length} 张在投放`,
          },
          {
            label: '注册 / 有效',
            value: `${sum('signups')} / ${sum('valid')}`,
            unit: '人',
            foot: `扫码转化 ${pct(sum('scans') ? sum('signups') / sum('scans') : null)}，可疑 ${sum('suspect')} 个`,
          },
          {
            label: '首单 / 拿奖励',
            value: `${sum('first_orders')} / ${sum('rewarded')}`,
            unit: '人',
            foot: `拉新奖励 ${yuan(sum('reward'))}`,
          },
          {
            label: '平均获客成本',
            value: allValid ? yuan(Math.round((cost + allReward) / allValid)) : '—',
            unit: '/有效居民',
            foot: `开码以来：投入 ${yuan(cost)} + 奖励 ${yuan(allReward)}，有效 ${allValid} 人`,
          },
        ]}
        before={<RuleCard o={o} />}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'off', label: '线下', filter: (r) => !r.online },
          { value: 'on', label: '线上', filter: (r) => r.online },
          { value: 'paused', label: '已停用', filter: (r) => r.status === 'paused' },
        ]}
        search={(r) => `${r.code} ${r.kind_name} ${r.community} ${r.owner} ${r.payee}`}
        searchHint="搜渠道码、小区、负责人、收款方"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        size={12}
        columns={[
          {
            title: '渠道',
            render: (r) => (
              <>
                <span className="cell-title">{r.kind_name}</span>
                <span className="cell-sub mono">{r.code}</span>
              </>
            ),
          },
          { title: '小区', render: (r) => r.community, nowrap: true },
          {
            title: '奖励给',
            render: (r) => (r.payee ? r.payee : <span className="muted">平台自有</span>),
          },
          { title: '扫码', render: (r) => r.stats.scans.toLocaleString('zh-CN'), align: 'r' },
          {
            title: '注册',
            render: (r) => (
              <>
                {r.stats.signups}
                {r.stats.suspect > 0 && <span className="cell-sub danger-text">可疑 {r.stats.suspect}</span>}
              </>
            ),
            align: 'r',
          },
          { title: '有效', render: (r) => r.stats.valid, align: 'r' },
          { title: '首单', render: (r) => r.stats.first_orders, align: 'r' },
          {
            title: '获客成本（累计）',
            render: (r) => (r.cac == null ? '—' : yuan(r.cac)),
            align: 'r',
            nowrap: true,
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {open && <CodeSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
    </>
  );
}

function RuleCard({ o }: { o: GrowthOptions }) {
  return (
    <Card title="拉新奖励和防刷规则" hint="后端按这些规则算">
      <KV
        items={{
          记到谁名下: '居民第一次扫的那张码；之后再扫别的码不改。没扫码直接下载注册的算自然注册',
          有效注册: `注册后 ${o.verify_days} 天内完成实名，且不是可疑注册`,
          拉新奖励: `有效注册、注册 ${o.window_days} 天内完成首单（验收评价完）的，每人 ${yuan(o.reward)}，记在首单那个月`,
          奖励给谁: Object.entries(o.kind_payee)
            .map(([k, p]) => `${o.kinds[k].name} → ${o.payee_kinds[p]}`)
            .join('；'),
          可疑注册: `同一台设备一天注册超过 ${o.fraud_max} 个账号，这几个都标可疑、不发奖励`,
          智能体分成:
            '付费智能体收入里「推广渠道」那份，按各渠道带来的有效居民占比分（自然注册、平台自有渠道那份归平台）',
          获客成本: '（物料投入 + 拉新奖励）÷ 有效注册人数',
        }}
      />
    </Card>
  );
}

function NewCode({ o, done }: { o: GrowthOptions; done: () => void }) {
  const { act } = useAct(done);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({
    kind: 'poster',
    community_id: o.communities[0]?.id ?? 0,
    owner: '',
    cost: '0',
    provider: '',
    note: '',
  });
  const payee = o.kind_payee[v.kind];
  const provs = o.providers.filter((p) => p.communities.includes(v.community_id));
  const comm = o.communities.find((c) => c.id === v.community_id);
  const payeeText =
    payee === 'property'
      ? `${comm?.name}物业（进物业分润单）`
      : payee === 'grid'
        ? '街道网格站（推广渠道分润单）'
        : payee === 'provider'
          ? '选的服务商（推广渠道分润单）'
          : '平台自有，不发奖励';
  return (
    <>
      <button className="btn primary" onClick={() => setOpen(true)}>
        <Plus size={16} /> 新建渠道码
      </button>
      {open && (
        <Modal
          title="新建渠道码"
          width={520}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!v.owner.trim() || (payee === 'provider' && !v.provider)}
                onClick={async () => {
                  const r = await act<{ id: number }>(
                    '/api/growth/channels',
                    {
                      kind: v.kind,
                      community_id: v.community_id,
                      owner: v.owner,
                      cost: Number(v.cost) || 0,
                      note: v.note,
                      provider_id: payee === 'provider' ? Number(v.provider) : null,
                    },
                    '渠道码已生成，可下载二维码投放',
                  );
                  if (r) {
                    close();
                    navigate(`/user/channels?id=${r.id}`, { replace: true });
                  }
                }}
              >
                <QrCode size={15} /> 生成
              </button>
            </>
          )}
        >
          <div className="form-grid">
            <Field label="推广方式" required>
              <select className="select" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
                {Object.entries(o.kinds)
                  .filter(([k]) => k !== 'event')
                  .map(([k, x]) => (
                    <option key={k} value={k}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="投放小区" required>
              <select
                className="select"
                value={v.community_id}
                onChange={(e) => setV({ ...v, community_id: Number(e.target.value), provider: '' })}
              >
                {o.communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            {payee === 'provider' && (
              <Field label="合作服务商" required full help="只能选在这个小区接单的服务商">
                <select
                  className="select"
                  value={v.provider}
                  onChange={(e) => setV({ ...v, provider: e.target.value })}
                >
                  <option value="">选择服务商</option>
                  {provs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="负责人" required>
              <input
                className="input"
                placeholder="如：网格员 刘芳"
                value={v.owner}
                onChange={(e) => setV({ ...v, owner: e.target.value })}
              />
            </Field>
            <Field label="物料投入（元）">
              <input
                type="number"
                min={0}
                className="input"
                value={v.cost}
                onChange={(e) => setV({ ...v, cost: e.target.value })}
              />
            </Field>
            <Field label="拉新奖励给" full>
              <span className="sub">{payeeText}</span>
            </Field>
            <Field label="备注" full>
              <input className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
            </Field>
          </div>
          <p className="muted small mt">活动现场注册用的码在社区活动审批通过时自动生成，这里不用建。</p>
        </Modal>
      )}
    </>
  );
}

const STAGE_TONE = { register: 'dim', verify: 'soft', bind: 'soft', use: 'solid', order: 'ok', member: 'ok' } as const;

function CodeSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: GrowthOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/growth/channels/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/growth/channels/${id}/${a}`;
  const can = me.can_write;
  return (
    <Sheet
      title={x ? `${x.community} · ${x.kind_name}` : '渠道码'}
      width={660}
      onClose={onClose}
      extra={x && <Status map={STATUS} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.payee && (
              <button className="btn" onClick={() => navigate('/finance/profit')}>
                看分润单
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && (
              <FormButton
                label="记一笔投入"
                title="记渠道投入"
                fields={[
                  { key: 'amount', label: '金额（元）', type: 'number', init: '0' },
                  { key: 'reason', label: '花在哪了', type: 'textarea' },
                ]}
                hint="物料、场地、地推补贴等，算进获客成本。"
                onOk={(v) => act(path('cost'), { amount: Number(v.amount), reason: v.reason }, '已记投入')}
              />
            )}
            {can && x.kind !== 'event' && x.status === 'on' && (
              <ReasonButton
                label="停用"
                title="停用渠道码"
                text={`停用后扫 ${x.code} 只能看介绍、不能注册；已注册的居民和已产生的奖励不受影响。`}
                need="停用原因"
                danger
                onOk={(r) => act(path('pause'), { reason: r }, '已停用')}
              />
            )}
            {can && x.kind !== 'event' && x.status === 'paused' && (
              <button className="btn primary" onClick={() => act(path('resume'), {}, '已恢复投放')}>
                恢复投放
              </button>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="拉新漏斗" extra={<span className="muted small">近 30 天注册的居民</span>}>
            <Funnel s={x.stats_30} />
          </Section>
          <Section title="近 14 天">
            <BarChart
              data={x.daily.map((r) => ({ label: r.day.slice(5), v: r.signups }))}
              x="label"
              y="v"
              label="注册人数"
              height={170}
            />
          </Section>
          <Section title="渠道码与奖励">
            <KV
              items={{
                渠道码: <span className="mono">{x.code}</span>,
                类型: x.online ? <Tag tone="solid">线上</Tag> : <Tag tone="soft">线下</Tag>,
                负责人: x.owner,
                奖励给: x.payee ? `${x.payee}（${o.payee_kinds[x.payee_kind]}）` : '平台自有，不发奖励',
                创建: dt(x.created_at),
                累计投入: yuan(x.cost),
                累计注册: `${x.stats_all.signups} 人（有效 ${x.stats_all.valid}，可疑 ${x.stats_all.suspect}）`,
                累计奖励: `${x.stats_all.rewarded} 人 × ${yuan(o.reward)} = ${yuan(x.stats_all.reward)}`,
                获客成本: x.cac == null ? '—' : `${yuan(x.cac)} / 有效居民（开码以来）`,
                备注: x.note || '—',
              }}
            />
          </Section>
          <Section title="最近注册的居民" extra={<span className="muted small">最多 30 位，手机号已脱敏</span>}>
            {x.residents.length === 0 ? (
              <p className="muted small">还没有居民扫这张码注册</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>居民</th>
                      <th>注册</th>
                      <th>走到</th>
                      <th>奖励</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.residents.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.name}
                          <span className="cell-sub">{r.house}</span>
                        </td>
                        <td className="sub nowrap">{dt(r.registered_at)}</td>
                        <td>
                          <Tag tone={STAGE_TONE[r.stage as keyof typeof STAGE_TONE]}>{o.funnel[r.stage]}</Tag>
                        </td>
                        <td className="small">
                          {r.suspect ? (
                            <span className="danger-text">{r.suspect}</span>
                          ) : r.rewarded ? (
                            <Tag tone="ok">已计奖励</Tag>
                          ) : r.valid ? (
                            <span className="muted">有效，待首单</span>
                          ) : (
                            <span className="muted">未实名</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}

function Funnel({ s }: { s: Stats }) {
  const steps: [string, number][] = [
    ['扫码', s.scans],
    ['注册', s.signups],
    ['有效注册', s.valid],
    ['首单', s.first_orders],
    ['拿奖励', s.rewarded],
  ];
  const max = Math.max(1, s.scans);
  return (
    <div className="stack">
      {steps.map(([k, v]) => (
        <div className="row" key={k}>
          <span style={{ width: 64 }} className="sub small">
            {k}
          </span>
          <div className="grow">
            <Meter value={v} max={max} text={v.toLocaleString('zh-CN')} />
          </div>
        </div>
      ))}
    </div>
  );
}
