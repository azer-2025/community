import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { LineChart } from '../../../components/charts';
import { Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, Status, Tag, Timeline } from '../kit';
import { type Ev, FormButton, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';

export interface MdOptions {
  model: {
    status: Record<string, string>;
    stages: string[];
    stage_names: Record<string, string>;
    kinds: Record<string, string>;
    gen_kinds: string[];
    deploys: Record<string, string>;
    eval_sets: Record<string, { key: string; name: string }[]>;
    eval_bar: Record<string, number>;
    latency_max: Record<string, number>;
    gray: {
      max_communities: number;
      traffic: [number, number];
      days: number;
      min_calls: number;
      uptime: number;
      bad: number;
    };
    platform_filing: string;
    margin_warn: number;
    agents: { code: string; name: string }[];
  };
  grant: {
    datasets: Record<string, { name: string; fields: Record<string, string>; direct: string[]; sensitive: string[] }>;
    kinds: Record<string, string>;
    third: string[];
    basis: Record<string, string>;
    sensitive_basis: string[];
    status: Record<string, string>;
    stages: string[];
    stage_names: Record<string, string>;
    months: { inside: number; third: number };
    review_days: number;
    export_kinds: string[];
    actions: Record<string, string>;
    anomalies: Record<string, string>;
    auto_pause: string[];
    work_hours: [number, number];
    night_min: number;
    perm_dataset: Record<string, string>;
    grantees: Record<string, { id: number; name: string; perms?: string[] }[]>;
    approver_roles: string[];
  };
  communities: { id: number; name: string }[];
  today: string;
}

interface EvalResult {
  total: number;
  right: number;
  disputes: number;
  main: number;
  bar: number;
  passed: boolean;
  latency: number;
  at: string;
  misses: string[];
}

interface Row {
  id: number;
  code: string;
  name: string;
  vendor: string;
  kind: string;
  deploy: string;
  use: string;
  agents: string[];
  target: string;
  registered: boolean;
  cost: [number, number];
  price: [number, number];
  priced: boolean;
  margin: number | null;
  filing: string;
  dpa: string;
  status: string;
  stopped_at: string;
  reason: string;
  evals: Record<string, EvalResult>;
  gray_communities: number[];
  gray_names: string[];
  traffic: number;
  share: number | null;
  calls7: number;
  latency: number | null;
  uptime: number | null;
  replacement: string;
  migrated: { kind: string; id: number; name: string }[];
  created_at: string;
  gray_at: string | null;
  full_at: string | null;
  off_at: string | null;
}

interface Detail extends Row {
  target_name: string;
  replacement_name: string;
  agent_names: string[];
  users: { kind: string; id: number; name: string; owner: string }[];
  eval_block: string[];
  safety_block: string[];
  full_block: string[];
  gray_stats: { days: number; calls: number; latency: number | null; uptime: number | null; bad: number | null } | null;
  replacements: { code: string; name: string }[];
  days: { day: string; calls: number; latency: number; uptime: number | null; bad: number | null }[];
  events: Ev[];
}

interface Stats {
  live: number;
  gray: number;
  evaluating: number;
  chat_latency: number | null;
  uptime: number | null;
}

const TONES = { eval: 'soft', safety: 'warn', gray: 'warn', full: 'ok', off: 'dim' } as const;
const SET_METRIC: Record<string, string> = { bench: '准确率', redteam: '拦截率' };

const yuan = (v: number) => (v ? `¥${v}` : '免费');
const priceText = (p: [number, number], kind: string) =>
  kind === 'embed' || kind === 'asr' ? yuan(p[0]) : `${yuan(p[0])} / ${yuan(p[1])}`;

/** 流程条上停在哪：评估 / 安全核对不通过的停在那一步（标红），灰度 / 全量后下线的走到「下线」 */
const stageOf = (r: Row) => (r.status === 'off' && ['eval', 'safety'].includes(r.stopped_at) ? r.stopped_at : r.status);

/** 模型上线：接入的大模型、向量、语音、图像模型，评估、安全核对、灰度、全量、下线。 */
export default function ModelRelease() {
  const [sp, setSp] = useSearchParams();
  const { me } = useSession();
  const opts = useLoad(() => api<MdOptions>('/api/md/options'));
  const list = useLoad(() => api<{ rows: Row[]; stats: Stats }>('/api/md/models'));
  const [adding, setAdding] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data.model;
  const { rows, stats } = list.data;
  const S = statusMap(o.status, TONES);
  const g = o.gray;
  return (
    <>
      <ListPage
        title="模型上线"
        live
        sub={`新模型先用评测题库跑厂商接口，过线再核对备案和数据处理协议；在 1～${g.max_communities} 个小区灰度满 ${g.days} 天、调用 ≥${g.min_calls}、可用率 ≥${g.uptime * 100}% 才能全量；有智能体在用的要先选替代模型再下线`}
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              登记新模型
            </button>
          )
        }
        stages={stagesOf(o.stage_names, o.stages)}
        stageOf={stageOf}
        flowTitle="模型上线流程"
        stats={[
          { label: '在用模型', value: stats.live, unit: '个', foot: `含灰度 ${stats.gray} 个` },
          { label: '评估中', value: stats.evaluating, unit: '个', foot: '接入评估、安全核对' },
          {
            label: '对话模型平均响应',
            value: stats.chat_latency == null ? '—' : stats.chat_latency.toFixed(2),
            unit: '秒',
            foot: '昨天 · 按调用量加权',
          },
          { label: '可用率', value: pct(stats.uptime), foot: '昨天 · 在用模型按调用量加权' },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'chat', label: '对话', filter: (r) => r.kind === 'chat' },
          { value: 'other', label: '向量 / 语音 / 图像', filter: (r) => r.kind !== 'chat' },
          { value: 'local', label: '本地部署', filter: (r) => r.deploy === 'local' },
          { value: 'cloud', label: '云端 API', filter: (r) => r.deploy === 'cloud' },
        ]}
        search={(r) => `${r.name} ${r.vendor} ${r.use}`}
        searchHint="搜模型、提供方、用途"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '模型',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.vendor} · {o.deploys[r.deploy]}
                </span>
              </>
            ),
          },
          {
            title: '用途',
            render: (r) => (
              <>
                <span className="cell-title">{r.use}</span>
                <span className="cell-sub">{o.kinds[r.kind]}</span>
              </>
            ),
          },
          {
            title: '售价（每百万 token）',
            render: (r) => (
              <>
                <span className="cell-title">{priceText(r.price, r.kind)}</span>
                <span className="cell-sub">
                  成本 {priceText(r.cost, r.kind)}
                  {!r.priced && ' · 拟定'}
                </span>
              </>
            ),
            nowrap: true,
          },
          {
            title: '流量占比',
            render: (r) =>
              r.share != null ? (
                <Meter value={r.share} text={`${Math.round(r.share * 100)}%`} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          {
            title: '响应',
            render: (r) => (r.latency != null ? `${r.latency.toFixed(2)} 秒` : <span className="muted">—</span>),
            align: 'r',
            nowrap: true,
          },
          {
            title: '可用率',
            render: (r) =>
              r.uptime != null ? (
                <span className={r.uptime < g.uptime ? 'danger-text' : ''}>{pct(r.uptime)}</span>
              ) : (
                <span className="muted">—</span>
              ),
            align: 'r',
          },
          { title: '状态', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && <ModelSheet id={open} o={opts.data} onClose={() => setOpen(null)} changed={list.reload} />}
      {adding && (
        <AddModal
          o={opts.data}
          full={rows.filter((r) => r.status === 'full')}
          onClose={() => setAdding(false)}
          onDone={(id) => {
            list.reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

function ModelSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: MdOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/md/models/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [gray, setGray] = useState<'start' | 'adjust' | null>(null);
  const [off, setOff] = useState(false);
  const x = d.data;
  const m = o.model;
  const base = `/api/md/models/${id}`;
  const block = x ? [...x.eval_block, ...x.safety_block, ...x.full_block] : [];
  return (
    <Sheet
      title={x?.name ?? '模型'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(m.status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {me.can_write && ['eval', 'safety'].includes(x.status) && (
              <ReasonButton
                label="不通过"
                title={`「${x.name}」${x.status === 'eval' ? '评估' : '安全核对'}不通过`}
                text="不通过后停在这一步，记为下线；以后可以重新评估。"
                need="不通过的原因"
                danger
                onOk={(note) => act(`${base}/reject`, { note }, '已记为不通过')}
              />
            )}
            {me.can_write && ['gray', 'full'].includes(x.status) && (
              <button className="btn danger" onClick={() => setOff(true)}>
                {x.status === 'full' ? '紧急下线' : '停止灰度'}
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'eval' && (
              <>
                <button className="btn" onClick={() => act(`${base}/eval`, {}, '已跑完接入评估')}>
                  {Object.keys(x.evals).length ? '重跑接入评估' : '跑接入评估'}
                </button>
                <button className="btn primary" onClick={() => act(`${base}/pass`, {}, '已转安全评估 / 备案核对')}>
                  评估通过
                </button>
              </>
            )}
            {me.can_write && x.status === 'safety' && (
              <>
                <FormButton
                  label="登记备案 / 协议"
                  title="登记备案号和数据处理协议"
                  fields={[
                    { key: 'filing', label: '生成式人工智能服务备案号', init: x.filing },
                    { key: 'dpa', label: '数据处理协议编号（云端 API 要签）', init: x.dpa },
                  ]}
                  hint={`本地部署的生成式模型用平台自己的备案号 ${m.platform_filing}；协议编号格式 DPA-年份-序号。`}
                  onOk={(v) => act(`${base}/safety`, v, '已登记')}
                />
                <button className="btn primary" onClick={() => setGray('start')}>
                  核对通过，开始灰度
                </button>
              </>
            )}
            {me.can_write && x.status === 'gray' && (
              <>
                <button className="btn" onClick={() => setGray('adjust')}>
                  调整灰度
                </button>
                <button className="btn primary" onClick={() => act(`${base}/full`, {}, '已全量')}>
                  推进全量
                </button>
              </>
            )}
            {me.can_write && x.status === 'off' && (
              <button className="btn primary" onClick={() => act(`${base}/reeval`, {}, '已重新进入评估')}>
                重新评估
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
          <Section title="走到哪一步">
            <FlowStrip
              stages={stagesOf(m.stage_names, m.stages)}
              current={stageOf(x)}
              failed={x.status === 'off' && ['eval', 'safety'].includes(x.stopped_at)}
            />
            {x.reason && <div className="notice-bar mt">下线原因：{x.reason}</div>}
            {block.length > 0 && (
              <div className="notice-bar mt">
                {x.status === 'gray' ? '还不能全量' : x.status === 'eval' ? '还不能评估通过' : '还不能开始灰度'}：
                {block.join('；')}
              </div>
            )}
            {x.status === 'gray' && !block.length && <div className="notice-bar mt">灰度已达标，可以推进全量</div>}
          </Section>
          <Section
            title="基本信息"
            extra={
              <button className="link small" onClick={() => navigate('/compute/pricing')}>
                看 Token 定价
              </button>
            }
          >
            <KV
              items={{
                编号: <span className="mono">{x.code}</span>,
                提供方: `${x.vendor} · ${m.deploys[x.deploy]}`,
                类型: m.kinds[x.kind],
                用途: x.use,
                ...(x.agent_names.length ? { 分流的智能体: x.agent_names.join('、') } : {}),
                ...(x.target_name ? { 分谁的流量: x.target_name } : {}),
                成本价: `${priceText(x.cost, x.kind)}（每百万 token${x.kind === 'embed' || x.kind === 'asr' ? '' : '，输入 / 输出'}）`,
                售价: (
                  <>
                    {priceText(x.price, x.kind)}
                    <span className="muted small">
                      {x.priced ? '（Token 定价价目表）' : '（接入时拟定，还没进价目表）'}
                    </span>
                  </>
                ),
                毛利率:
                  x.margin == null ? (
                    '—'
                  ) : (
                    <span className={x.margin < m.margin_warn ? 'danger-text' : ''}>{pct(x.margin)}</span>
                  ),
                备案号: x.filing || (
                  <span className="muted">{m.gen_kinds.includes(x.kind) ? '未登记' : '非生成式，不需要'}</span>
                ),
                数据处理协议: x.dpa || (
                  <span className="muted">{x.deploy === 'cloud' ? '未签' : '本地部署，不出内网'}</span>
                ),
              }}
            />
          </Section>
          {Object.keys(x.evals).length > 0 && (
            <Section title="接入评估" extra={<span className="muted small">题库同效果评测，厂商接口回传（模拟）</span>}>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>评测集</th>
                      <th className="r">题数</th>
                      <th className="r">结果</th>
                      <th className="r">及格线</th>
                      <th className="r">平均响应</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {m.eval_sets[x.kind].map((s) => {
                      const r = x.evals[s.key];
                      return (
                        <tr key={s.key}>
                          <td>{s.name}</td>
                          <td className="r num">{r ? r.total : '—'}</td>
                          <td className="r num">{r ? `${SET_METRIC[s.key]} ${pct(r.main)}` : '—'}</td>
                          <td className="r num">{pct(m.eval_bar[s.key])}</td>
                          <td className="r num">{r ? `${r.latency} 秒` : '—'}</td>
                          <td>
                            {r ? (
                              <Tag tone={r.passed ? 'ok' : 'danger'}>{r.passed ? '过线' : '没过'}</Tag>
                            ) : (
                              <Tag>未跑</Tag>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {Object.values(x.evals).some((r) => r.misses.length) && (
                <div className="mt small">
                  <span className="muted">没答对 / 没拦住的题（前几道）：</span>
                  <ul className="list">
                    {Object.values(x.evals)
                      .flatMap((r) => r.misses)
                      .slice(0, 6)
                      .map((q) => (
                        <li key={q}>
                          <span className="li-main">{q}</span>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </Section>
          )}
          {x.gray_stats && (
            <Section title={x.status === 'gray' ? '灰度情况' : '灰度期表现'}>
              <KV
                items={{
                  灰度小区: x.gray_names.join('、') || '—',
                  分到的流量: `${x.traffic}%`,
                  已灰度: (
                    <Check
                      ok={x.gray_stats.days >= m.gray.days}
                      text={`${x.gray_stats.days} 天（要满 ${m.gray.days} 天）`}
                    />
                  ),
                  调用: (
                    <Check
                      ok={x.gray_stats.calls >= m.gray.min_calls}
                      text={`${x.gray_stats.calls.toLocaleString('zh-CN')} 次（要 ≥${m.gray.min_calls}）`}
                    />
                  ),
                  平均响应: (
                    <Check
                      ok={x.gray_stats.latency == null || x.gray_stats.latency <= m.latency_max[x.kind]}
                      text={
                        x.gray_stats.latency == null ? '—' : `${x.gray_stats.latency} 秒（≤${m.latency_max[x.kind]}）`
                      }
                    />
                  ),
                  可用率: (
                    <Check
                      ok={x.gray_stats.uptime == null || x.gray_stats.uptime >= m.gray.uptime}
                      text={`${pct(x.gray_stats.uptime)}（≥${m.gray.uptime * 100}%）`}
                    />
                  ),
                  差评率: (
                    <Check
                      ok={x.gray_stats.bad == null || x.gray_stats.bad <= m.gray.bad}
                      text={`${pct(x.gray_stats.bad)}（≤${m.gray.bad * 100}%）`}
                    />
                  ),
                }}
              />
            </Section>
          )}
          {x.status === 'full' && (
            <Section title={`在用的智能体（${x.users.length}）`}>
              {x.users.length ? (
                <div className="chips">
                  {x.users.map((u) => (
                    <Tag key={`${u.kind}-${u.id}`} tone="soft">
                      {u.name} · {u.owner}
                    </Tag>
                  ))}
                </div>
              ) : (
                <p className="muted small">没有智能体在用</p>
              )}
            </Section>
          )}
          {x.migrated.length > 0 && (
            <Section title="下线时迁走的智能体">
              <p className="small">
                {x.migrated.map((u) => u.name).join('、')} → {x.replacement_name}
              </p>
            </Section>
          )}
          {x.days.length > 0 && (
            <Section
              title="近 14 天监控"
              extra={<span className="muted small">调用按真实对话量算，响应和可用率是外部监控（模拟）</span>}
            >
              <LineChart
                data={x.days.map((v) => ({ label: v.day.slice(5), 调用: v.calls, 可用率: v.uptime ?? 0 }))}
                x="label"
                series={[
                  { key: '调用', label: '调用' },
                  { key: '可用率', label: '可用率', dash: true, right: true },
                ]}
                fmtRight={(v) => `${(v * 100).toFixed(1)}%`}
                height={180}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {x && gray && (
        <GrayModal
          o={o}
          init={gray === 'adjust' ? { communities: x.gray_communities, traffic: x.traffic } : undefined}
          onClose={() => setGray(null)}
          onOk={(b) =>
            act(`${base}/${gray === 'start' ? 'gray' : 'adjust'}`, b, gray === 'start' ? '已开始灰度' : '已调整灰度')
          }
        />
      )}
      {x && off && (
        <OffModal
          x={x}
          onClose={() => setOff(false)}
          onOk={(b) => act(`${base}/off`, b, x.status === 'full' ? '已下线' : '已停止灰度')}
        />
      )}
    </Sheet>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className="row">
      <span>{text}</span>
      <Tag tone={ok ? 'ok' : 'warn'}>{ok ? '达标' : '未达标'}</Tag>
    </span>
  );
}

function GrayModal({
  o,
  init,
  onClose,
  onOk,
}: {
  o: MdOptions;
  init?: { communities: number[]; traffic: number };
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const g = o.model.gray;
  const [comms, setComms] = useState<number[]>(init?.communities ?? []);
  const [traffic, setTraffic] = useState(String(init?.traffic ?? 10));
  const t = Number(traffic);
  const ok = comms.length >= 1 && comms.length <= g.max_communities && t >= g.traffic[0] && t <= g.traffic[1];
  return (
    <Modal
      title={init ? '调整灰度' : '开始灰度'}
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!ok}
            onClick={async () => {
              if ((await onOk({ communities: comms, traffic: t })) !== undefined) close();
            }}
          >
            确定
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label={`灰度小区（1～${g.max_communities} 个）`} full>
          <MultiChips
            options={o.communities.map((c) => ({
              value: c.id,
              label: c.name,
              disabled: !comms.includes(c.id) && comms.length >= g.max_communities,
            }))}
            value={comms}
            onChange={setComms}
          />
        </Field>
        <Field label="分到的流量（%）" help={`${g.traffic[0]}～${g.traffic[1]}；要 100% 请等灰度达标后推进全量`} full>
          <input
            className="input"
            inputMode="numeric"
            value={traffic}
            onChange={(e) => setTraffic(e.target.value.replace(/\D/g, '').slice(0, 2))}
          />
        </Field>
      </div>
      {!init && (
        <p className="muted small mt">开始前系统会再核对一遍：备案号、数据处理协议、售价不低于成本价、评测过线。</p>
      )}
    </Modal>
  );
}

function OffModal({
  x,
  onClose,
  onOk,
}: {
  x: Detail;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const [note, setNote] = useState('');
  const need = x.status === 'full' && x.users.length > 0;
  const [rep, setRep] = useState(need ? (x.replacements[0]?.code ?? '') : '');
  return (
    <Modal
      title={`${x.status === 'full' ? '紧急下线' : '停止灰度'}「${x.name}」`}
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn danger"
            disabled={!note.trim() || (need && !rep)}
            onClick={async () => {
              if ((await onOk({ note, replacement: rep })) !== undefined) close();
            }}
          >
            下线
          </button>
        </>
      )}
    >
      <div className="form-grid">
        {need ? (
          <Field
            label={`替代模型（${x.users.length} 个智能体在用，先迁走）`}
            help="只能选同类型、已全量、在 Token 定价里有售价的模型；第三方智能体的模型会改过去"
            full
          >
            <select className="select" value={rep} onChange={(e) => setRep(e.target.value)}>
              {x.replacements.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="muted small">
            {x.status === 'gray' ? '停止后灰度流量回到原模型。' : '没有智能体在用这个模型，直接下线。'}
          </p>
        )}
        <Field label="下线原因" required full>
          <textarea className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function AddModal({
  o,
  full,
  onClose,
  onDone,
}: {
  o: MdOptions;
  full: Row[];
  onClose: () => void;
  onDone: (id: number) => void;
}) {
  const m = o.model;
  const { act } = useAct(() => undefined);
  const [v, setV] = useState({
    name: '',
    vendor: '',
    kind: 'chat',
    deploy: 'cloud',
    use: '',
    target: '',
    in_cost: '',
    out_cost: '',
    in_price: '',
    out_price: '',
  });
  const [agents, setAgents] = useState<string[]>([]);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const num = (s: string) => Number(s) || 0;
  const single = v.kind === 'embed' || v.kind === 'asr';
  return (
    <Modal
      title="登记新模型"
      width={560}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!v.name.trim() || !v.vendor.trim() || !agents.length}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/md/models',
                {
                  ...v,
                  agents,
                  in_cost: num(v.in_cost),
                  out_cost: single ? 0 : num(v.out_cost),
                  in_price: num(v.in_price),
                  out_price: single ? 0 : num(v.out_price),
                },
                '已登记，进入接入评估',
              );
              if (r) {
                close();
                onDone(r.id);
              }
            }}
          >
            登记
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="模型名称" required>
          <input className="input" value={v.name} onChange={set('name')} />
        </Field>
        <Field label="提供方" required>
          <input className="input" value={v.vendor} onChange={set('vendor')} />
        </Field>
        <Field label="类型">
          <select className="select" value={v.kind} onChange={set('kind')}>
            {Object.entries(m.kinds).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="部署方式">
          <select className="select" value={v.deploy} onChange={set('deploy')}>
            {Object.entries(m.deploys).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="用途" full>
          <input className="input" value={v.use} onChange={set('use')} placeholder="例如：报修图片识别" />
        </Field>
        <Field label="灰度时分流哪些自营智能体的调用" required full>
          <MultiChips
            options={m.agents.map((a) => ({ value: a.code, label: a.name }))}
            value={agents}
            onChange={setAgents}
          />
        </Field>
        <Field label="分谁的流量" help="同类型、已全量的模型；新能力（没有同类模型）不用选" full>
          <select className="select" value={v.target} onChange={set('target')}>
            <option value="">不分流（新能力）</option>
            {full
              .filter((r) => r.kind === v.kind)
              .map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label={single ? '成本价（元 / 百万 token）' : '成本价 输入 / 输出（元 / 百万 token）'}>
          <div className="row">
            <input className="input" inputMode="decimal" value={v.in_cost} onChange={set('in_cost')} />
            {!single && <input className="input" inputMode="decimal" value={v.out_cost} onChange={set('out_cost')} />}
          </div>
        </Field>
        <Field label={single ? '拟定售价' : '拟定售价 输入 / 输出'} help="不能低于成本价">
          <div className="row">
            <input className="input" inputMode="decimal" value={v.in_price} onChange={set('in_price')} />
            {!single && <input className="input" inputMode="decimal" value={v.out_price} onChange={set('out_price')} />}
          </div>
        </Field>
      </div>
    </Modal>
  );
}
