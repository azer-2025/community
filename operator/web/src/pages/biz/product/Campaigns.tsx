import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Field, Modal, Sheet } from '../../../components/ui';
import { COMMUNITIES, communityName, PROVIDERS, providerShort } from '../common';
import {
  FlowStrip,
  KV,
  ListPage,
  Meter,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Timeline,
  type TimelineItem,
  useRows,
  yuan,
} from '../kit';

const STAGES: Stage[] = [
  { value: 'plan', label: '策划' },
  { value: 'approve', label: '审批' },
  { value: 'warm', label: '预热' },
  { value: 'signup', label: '报名中' },
  { value: 'live', label: '进行' },
  { value: 'review', label: '复盘' },
];
const STATUS: StatusMap = {
  plan: ['策划中', 'dim'],
  approve: ['待审批', 'solid'],
  warm: ['预热中', 'soft'],
  signup: ['报名中', 'warn'],
  live: ['进行中', 'ok'],
  review: ['已复盘', 'soft'],
};
const NEXT_TEXT: Record<string, string> = {
  plan: '提交审批',
  approve: '审批通过',
  warm: '开放报名',
  signup: '报名截止，活动开始',
  live: '活动结束，写复盘',
};
const LOG_TITLE: Record<string, string> = {
  plan: '创建活动方案',
  approve: '提交审批',
  warm: '审批通过，开始预热',
  signup: '开放报名',
  live: '报名截止，活动开始',
  review: '活动结束，完成复盘',
};
const CHECKLIST = ['场地确认', '合作方签约', '物料到位', '消息触达已排期', '安全预案', '志愿者排班'];

interface Row {
  id: string;
  name: string;
  community: string;
  date: string;
  partners: string[];
  budget: number;
  spent: number;
  cap: number;
  signups: number;
  arrived: number;
  status: string;
  done: string[];
  newUsers: number;
  score: number;
  log: TimelineItem[];
}

const A: [string, string, string, string[], number, number, string][] = [
  ['澍园邻里节', 'c1', '11-15 周六', ['p5', 'p1'], 8000, 300, 'signup'],
  ['银发义诊进社区', 'c5', '11-18 周二', ['p4', 'p3'], 3000, 120, 'warm'],
  ['垃圾分类积分兑换日', 'c2', '11-20 周四', ['p5'], 2500, 400, 'approve'],
  ['冬季家电免费检测', 'c4', '11-23 周日', ['p2'], 4000, 200, 'plan'],
  ['寒假托管开班说明会', 'c3', '12-06 周六', ['p7'], 1500, 80, 'plan'],
  ['重阳敬老宴', 'c5', '10-29', ['p3', 'p5'], 6000, 150, 'review'],
  ['暑期托管结营汇演', 'c1', '08-28', ['p7'], 3500, 120, 'review'],
  ['国庆邻里市集', 'c4', '10-03', ['p5', 'p8'], 9000, 500, 'review'],
  ['反诈宣传进楼栋', 'c2', '11-09 今天', [], 800, 100, 'live'],
  ['管道保养知识课', 'c3', '11-12 周三', ['p6'], 1000, 60, 'signup'],
  ['亲子手工 DIY', 'c4', '11-16 周日', ['p7'], 1800, 40, 'warm'],
  ['老人智能手机课', 'c5', '11-11 周二', ['p3'], 600, 30, 'live'],
  ['邻里跑腿志愿者招募', 'c1', '11-25 周二', ['p8'], 500, 50, 'approve'],
];

function make(): Row[] {
  return A.map(([name, community, date, partners, budget, cap, status], i) => {
    const at = STAGES.findIndex((s) => s.value === status);
    const signups = at >= 3 ? Math.round(cap * (status === 'signup' ? 0.6 : 0.92 + (i % 3) / 30)) : 0;
    const arrived = at >= 5 ? Math.round(signups * (0.78 + (i % 4) / 25)) : at === 4 ? Math.round(signups * 0.5) : 0;
    return {
      id: `HD-${String(i + 1).padStart(3, '0')}`,
      name,
      community,
      date,
      partners,
      budget,
      spent: at >= 5 ? Math.round(budget * (0.82 + (i % 4) / 20)) : at >= 2 ? Math.round(budget * 0.35) : 0,
      cap,
      signups,
      arrived,
      status,
      done: CHECKLIST.slice(0, Math.min(CHECKLIST.length, at * 2)),
      newUsers: at >= 5 ? Math.round(arrived * 0.18) : 0,
      score: 4.2 + (i % 4) / 10,
      log: STAGES.slice(0, at + 1).map((s, j) => ({
        title: LOG_TITLE[s.value],
        meta: `${['10-12', '10-15', '10-20', '10-28', '11-05', '11-07'][j]} · ${j === 1 ? '陈静' : '王晓'}`,
      })),
    };
  });
}

/** 活动策划：社区活动从策划、审批、预热、报名到进行和复盘；合作方来自入驻的服务商。 */
export default function Campaigns() {
  const [rows, patch, add] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const cur = rows.find((r) => r.id === open);
  const advance = (r: Row) => {
    const i = STAGES.findIndex((s) => s.value === r.status);
    const to = STAGES[i + 1];
    if (!to) return;
    const change: Partial<Row> = {
      status: to.value,
      log: [...r.log, { title: LOG_TITLE[to.value], meta: '刚刚 · 你' }],
    };
    if (to.value === 'live') change.signups = Math.max(r.signups, Math.round(r.cap * 0.9));
    if (to.value === 'review') {
      change.arrived = Math.round(r.signups * 0.85);
      change.spent = Math.round(r.budget * 0.9);
      change.newUsers = Math.round(r.signups * 0.15);
    }
    patch(r.id, change, `已进入「${to.label}」`);
  };
  const reviewed = rows.filter((r) => r.status === 'review');

  return (
    <>
      <ListPage
        title="活动策划"
        sub="社区线下活动的全过程：方案审批后预热、开放报名，结束后复盘到场率、花费和拉新"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 新建活动
          </button>
        }
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="活动流程"
        stats={[
          {
            label: '本月活动',
            value: rows.filter((r) => r.status !== 'review').length,
            unit: '场',
            foot: `已复盘 ${reviewed.length} 场`,
          },
          {
            label: '报名人数',
            value: rows.reduce((s, r) => s + r.signups, 0).toLocaleString('zh-CN'),
            unit: '人',
            foot: '进行中和已结束的',
          },
          {
            label: '平均到场率',
            value: (
              (reviewed.reduce((s, r) => s + r.arrived, 0) /
                Math.max(
                  1,
                  reviewed.reduce((s, r) => s + r.signups, 0),
                )) *
              100
            ).toFixed(1),
            unit: '%',
            foot: '已复盘活动',
          },
          {
            label: '预算执行',
            value: yuan(
              rows.reduce((s, r) => s + r.spent, 0),
              true,
            ),
            foot: `总预算 ${yuan(
              rows.reduce((s, r) => s + r.budget, 0),
              true,
            )}`,
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          ...COMMUNITIES.slice(0, 5).map((c) => ({
            value: c.id,
            label: c.name,
            filter: (r: Row) => r.community === c.id,
          })),
        ]}
        search={(r) => `${r.name} ${communityName(r.community)}`}
        searchHint="搜活动"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '活动',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {communityName(r.community)} · {r.date}
                </span>
              </>
            ),
          },
          {
            title: '合作方',
            render: (r) =>
              r.partners.length ? r.partners.map(providerShort).join('、') : <span className="muted">社区自办</span>,
          },
          {
            title: '报名',
            render: (r) =>
              r.signups ? (
                <Meter value={r.signups} max={r.cap} text={`${r.signups}/${r.cap}`} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '到场', render: (r) => (r.arrived ? r.arrived : '—'), align: 'r' },
          { title: '预算', render: (r) => yuan(r.budget), align: 'r', nowrap: true },
          { title: '已花', render: (r) => (r.spent ? yuan(r.spent) : '—'), align: 'r', nowrap: true },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.name}
          width={640}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {['warm', 'signup'].includes(cur.status) && (
                <button className="btn" onClick={() => navigate('/user/messages')}>
                  去发报名通知
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {NEXT_TEXT[cur.status] && (
                <button className="btn primary" onClick={() => advance(cur)}>
                  {NEXT_TEXT[cur.status]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="活动信息">
            <KV
              items={{
                编号: <span className="mono">{cur.id}</span>,
                小区: communityName(cur.community),
                时间: cur.date,
                名额: `${cur.cap} 人`,
                合作方: cur.partners.length
                  ? cur.partners.map((p) => PROVIDERS.find((x) => x.id === p)?.name).join('、')
                  : '社区自办',
                预算: yuan(cur.budget),
              }}
            />
          </Section>
          <Section
            title="筹备清单"
            extra={
              <span className="muted small">
                {cur.done.length} / {CHECKLIST.length}
              </span>
            }
          >
            <div className="grid g2" style={{ gap: 10 }}>
              {CHECKLIST.map((c) => (
                <label key={c} className="check">
                  <input
                    type="checkbox"
                    checked={cur.done.includes(c)}
                    onChange={(e) =>
                      patch(cur.id, { done: e.target.checked ? [...cur.done, c] : cur.done.filter((x) => x !== c) })
                    }
                  />
                  {c}
                </label>
              ))}
            </div>
          </Section>
          {cur.status === 'review' && (
            <Section title="复盘数据">
              <KV
                items={{
                  报名: `${cur.signups} 人`,
                  到场: `${cur.arrived} 人（${((cur.arrived / Math.max(1, cur.signups)) * 100).toFixed(0)}%）`,
                  实际花费: `${yuan(cur.spent)}（预算 ${yuan(cur.budget)}）`,
                  人均成本: yuan(Math.round(cur.spent / Math.max(1, cur.arrived))),
                  现场新注册: `${cur.newUsers} 人`,
                  参与者评分: `${cur.score.toFixed(1)} / 5`,
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state: i === cur.log.length - 1 && cur.status !== 'review' ? 'now' : 'done',
              }))}
            />
          </Section>
        </Sheet>
      )}
      {creating && (
        <NewActivity
          onClose={() => setCreating(false)}
          onSave={(f) =>
            add(
              {
                id: `HD-${String(rows.length + 1).padStart(3, '0')}`,
                ...f,
                spent: 0,
                signups: 0,
                arrived: 0,
                status: 'plan',
                done: [],
                newUsers: 0,
                score: 0,
                log: [{ title: '创建活动方案', meta: '刚刚 · 你' }],
              },
              '活动已创建，填好筹备清单后提交审批',
            )
          }
        />
      )}
    </>
  );
}

function NewActivity({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (f: {
    name: string;
    community: string;
    date: string;
    partners: string[];
    budget: number;
    cap: number;
  }) => void;
}) {
  const [f, setF] = useState({
    name: '',
    community: COMMUNITIES[0].id as string,
    date: '',
    partner: '',
    budget: 2000,
    cap: 100,
  });
  return (
    <Modal
      title="新建活动"
      onClose={onClose}
      width={540}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!f.name.trim() || !f.date.trim()}
            onClick={() => {
              onSave({
                name: f.name.trim(),
                community: f.community,
                date: f.date.trim(),
                partners: f.partner ? [f.partner] : [],
                budget: f.budget,
                cap: f.cap,
              });
              close();
            }}
          >
            创建
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="活动名称" required full htmlFor="hd-name">
          <input id="hd-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="小区" htmlFor="hd-comm">
          <select
            id="hd-comm"
            className="select"
            value={f.community}
            onChange={(e) => setF({ ...f, community: e.target.value })}
          >
            {COMMUNITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="时间" required htmlFor="hd-date">
          <input
            id="hd-date"
            className="input"
            placeholder="如：11-30 周日"
            value={f.date}
            onChange={(e) => setF({ ...f, date: e.target.value })}
          />
        </Field>
        <Field label="合作方" full htmlFor="hd-p">
          <select
            id="hd-p"
            className="select"
            value={f.partner}
            onChange={(e) => setF({ ...f, partner: e.target.value })}
          >
            <option value="">社区自办</option>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="预算（元）" htmlFor="hd-b">
          <input
            id="hd-b"
            type="number"
            min={0}
            className="input"
            value={f.budget}
            onChange={(e) => setF({ ...f, budget: Number(e.target.value) })}
          />
        </Field>
        <Field label="名额" htmlFor="hd-cap">
          <input
            id="hd-cap"
            type="number"
            min={1}
            className="input"
            value={f.cap}
            onChange={(e) => setF({ ...f, cap: Number(e.target.value) })}
          />
        </Field>
      </div>
    </Modal>
  );
}
