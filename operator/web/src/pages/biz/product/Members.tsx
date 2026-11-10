import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Card, Field, Modal, Sheet } from '../../../components/ui';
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
  { value: 'issue', label: '发放' },
  { value: 'redeem', label: '核销' },
  { value: 'review', label: '复盘' },
];
const STATUS: StatusMap = {
  plan: ['策划中', 'dim'],
  approve: ['待审批', 'solid'],
  issue: ['发放中', 'warn'],
  redeem: ['核销中', 'ok'],
  review: ['已复盘', 'soft'],
};
const LOG_TITLE: Record<string, string> = {
  plan: '创建活动方案',
  approve: '提交审批',
  issue: '审批通过，开始发放',
  redeem: '发放完毕，开始核销',
  review: '活动结束，完成复盘',
};
const ACTION: Record<string, string> = {
  plan: '提交审批',
  approve: '审批通过，开始发放',
  issue: '发放完毕，进入核销',
  redeem: '活动结束，出复盘',
};

/** 会员等级与权益 */
const LEVELS = [
  { name: '普通会员', count: 5786, renew: '—', rule: '注册即是', perks: '基础 AI 问答、报修、缴费' },
  { name: '银卡会员', count: 554, renew: '71%', rule: '月卡 ¥19.9', perks: '服务 95 折、每月 1 次免上门费' },
  { name: '金卡会员', count: 188, renew: '83%', rule: '年卡 ¥199', perks: '服务 9 折、优先派单、专属客服' },
  {
    name: '银发关怀',
    count: 214,
    renew: '88%',
    rule: '75 岁以上，政府补贴',
    perks: '每周电话问候、紧急呼叫、上门巡访',
  },
];

interface Row {
  id: string;
  name: string;
  kind: string;
  target: string;
  value: string;
  budget: number;
  issued: number;
  claimed: number;
  used: number;
  revenue: number;
  status: string;
  period: string;
  log: TimelineItem[];
}

const C: [string, string, string, string, number, number, string, string][] = [
  ['家政保洁 8 折券', '折扣券', '家政老客户', '8 折，最高减 ¥40', 8000, 400, 'redeem', '11-01 ~ 11-30'],
  ['新人首单立减 15', '满减券', '新注册用户', '满 50 减 15', 12000, 800, 'redeem', '10-15 ~ 11-15'],
  ['银卡升金卡体验', '体验卡', '银卡会员', '金卡权益 30 天', 0, 300, 'issue', '11-05 ~ 12-05'],
  ['会员日 9 折', '折扣券', '全部会员', '全场服务 9 折', 6000, 742, 'review', '10-18'],
  ['重阳节银发关怀礼包', '礼包', '银发关怀会员', '免费上门理发 1 次', 5000, 214, 'review', '10-29'],
  ['管道疏通满 80 减 20', '满减券', '近 90 天报修过的', '满 80 减 20', 3000, 150, 'approve', '11-12 ~ 12-12'],
  ['推荐好友得月卡', '裂变', '全部会员', '每推荐 1 人得 7 天月卡', 4000, 0, 'plan', '12-01 ~ 12-31'],
  ['冬季家电清洗套餐券', '满减券', '全部注册用户', '满 200 减 50', 10000, 500, 'approve', '11-15 ~ 12-31'],
  ['年卡续费 8.5 折', '折扣券', '金卡 30 天内到期', '年卡 8.5 折', 2000, 46, 'issue', '11-01 ~ 11-30'],
  ['跑腿免配送费', '免费券', '江景苑住户', '免 1 次跑腿费', 1500, 300, 'redeem', '11-01 ~ 11-20'],
  ['托育体验课', '体验卡', '有学龄儿童家庭', '免费体验 1 天', 3500, 120, 'review', '10-08 ~ 10-31'],
  ['双 12 会员加倍积分', '积分', '全部会员', '积分 2 倍', 0, 0, 'plan', '12-12'],
];

function make(): Row[] {
  return C.map(([name, kind, target, value, budget, issued, status, period], i) => {
    const at = STAGES.findIndex((s) => s.value === status);
    const claimed = at >= 2 ? Math.round(issued * (0.62 + (i % 4) / 20)) : 0;
    const used = at >= 3 ? Math.round(claimed * (0.38 + (i % 3) / 10)) : 0;
    const log: TimelineItem[] = STAGES.slice(0, at + 1).map((s, j) => ({
      title: LOG_TITLE[s.value],
      meta: `${['10-20', '10-22', '10-25', '11-01', '11-06'][j]} · ${j === 1 ? '陈静' : '王晓'}`,
    }));
    return {
      id: `HY-${String(i + 1).padStart(3, '0')}`,
      name,
      kind,
      target,
      value,
      budget,
      issued,
      claimed,
      used,
      revenue: used * (60 + (i % 5) * 35),
      status,
      period,
      log,
    };
  });
}

/** 会员营销：会员等级与权益，以及发券、体验卡这类营销活动从策划到复盘。 */
export default function Members() {
  const [rows, patch, add] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const cur = rows.find((r) => r.id === open);
  const advance = (r: Row) => {
    const i = STAGES.findIndex((s) => s.value === r.status);
    const to = STAGES[i + 1];
    if (!to) return;
    const change: Partial<Row> = {
      status: to.value,
      log: [...r.log, { title: LOG_TITLE[to.value], meta: '刚刚 · 你' }],
    };
    // 演示：发放后有领取，核销期有使用
    if (to.value === 'issue') change.claimed = Math.round(r.issued * 0.4);
    if (to.value === 'redeem') change.used = Math.round(r.claimed * 0.3);
    patch(r.id, change, `已进入「${to.label}」`);
  };
  const done = rows.filter((r) => r.used > 0);

  return (
    <>
      <ListPage
        title="会员营销"
        sub="会员分四个等级；发券、体验卡、积分活动先策划审批再发放，核销结束后复盘看投入产出"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 新建营销券
          </button>
        }
        after={
          <Card title="会员等级与权益" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>等级</th>
                    <th>怎么获得</th>
                    <th>权益</th>
                    <th className="r">人数</th>
                    <th className="r">续费率</th>
                  </tr>
                </thead>
                <tbody>
                  {LEVELS.map((l) => (
                    <tr key={l.name}>
                      <td className="nowrap">
                        <span className="cell-title">{l.name}</span>
                      </td>
                      <td className="sub">{l.rule}</td>
                      <td className="sub">{l.perks}</td>
                      <td className="r num">{l.count.toLocaleString('zh-CN')}</td>
                      <td className="r num">{l.renew}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        }
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="营销活动流程"
        stats={[
          { label: '付费会员', value: 742, unit: '人', foot: '银卡 554 · 金卡 188' },
          {
            label: '本月发券',
            value: rows
              .reduce((s, r) => s + (r.status === 'plan' || r.status === 'approve' ? 0 : r.issued), 0)
              .toLocaleString('zh-CN'),
            unit: '张',
            foot: `${rows.length} 个活动`,
          },
          {
            label: '核销率',
            value: (
              (done.reduce((s, r) => s + r.used, 0) /
                Math.max(
                  1,
                  done.reduce((s, r) => s + r.claimed, 0),
                )) *
              100
            ).toFixed(1),
            unit: '%',
            foot: '已领取的券里用掉的',
          },
          {
            label: '营销 ROI',
            value: (
              done.reduce((s, r) => s + r.revenue, 0) /
              Math.max(
                1,
                done.reduce((s, r) => s + r.budget, 0),
              )
            ).toFixed(1),
            foot: '带来的订单额 / 预算',
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          ...['满减券', '折扣券', '免费券', '体验卡', '积分', '礼包', '裂变'].map((k) => ({
            value: k,
            label: k,
            filter: (r: Row) => r.kind === k,
          })),
        ]}
        search={(r) => `${r.name} ${r.target}`}
        searchHint="搜活动、人群"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '活动 / 券',
            render: (r) => (
              <>
                <span className="cell-title">{r.name}</span>
                <span className="cell-sub">
                  {r.kind} · {r.value}
                </span>
              </>
            ),
          },
          { title: '面向', render: (r) => r.target },
          { title: '有效期', render: (r) => r.period, nowrap: true },
          { title: '发放', render: (r) => r.issued.toLocaleString('zh-CN'), align: 'r' },
          { title: '领取', render: (r) => (r.claimed ? r.claimed.toLocaleString('zh-CN') : '—'), align: 'r' },
          {
            title: '核销',
            render: (r) =>
              r.used ? (
                <Meter value={r.used} max={Math.max(1, r.claimed)} text={String(r.used)} />
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.name}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'approve' && (
                <button
                  className="btn"
                  onClick={() =>
                    patch(
                      cur.id,
                      { status: 'plan', log: [...cur.log, { title: '审批退回', meta: '刚刚 · 你', state: 'bad' }] },
                      '已退回策划',
                    )
                  }
                >
                  退回修改
                </button>
              )}
              {ACTION[cur.status] && (
                <button className="btn primary" onClick={() => advance(cur)}>
                  {ACTION[cur.status]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="活动设置">
            <KV
              items={{
                编号: <span className="mono">{cur.id}</span>,
                类型: cur.kind,
                面额: cur.value,
                面向人群: cur.target,
                有效期: cur.period,
                预算: cur.budget ? yuan(cur.budget) : '不占预算',
              }}
            />
          </Section>
          <Section title="效果">
            <KV
              items={{
                发放: `${cur.issued} 张`,
                领取: `${cur.claimed} 张`,
                核销: `${cur.used} 张`,
                核销率: cur.claimed ? `${((cur.used / cur.claimed) * 100).toFixed(1)}%` : '—',
                带来订单额: cur.revenue ? yuan(cur.revenue) : '—',
                ROI: cur.budget && cur.revenue ? (cur.revenue / cur.budget).toFixed(1) : '—',
              }}
            />
            {cur.status === 'review' && (
              <div className="notice-bar mt">
                复盘：
                {cur.revenue > cur.budget
                  ? '带来的订单额高于投入，可以常态化。'
                  : '投入产出偏低，下次缩小人群或提高门槛。'}
              </div>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state: l.state ?? (i === cur.log.length - 1 && cur.status !== 'review' ? 'now' : 'done'),
              }))}
            />
          </Section>
        </Sheet>
      )}
      {creating && (
        <NewCoupon
          onClose={() => setCreating(false)}
          onSave={(f) =>
            add(
              {
                id: `HY-${String(rows.length + 1).padStart(3, '0')}`,
                ...f,
                claimed: 0,
                used: 0,
                revenue: 0,
                status: 'plan',
                log: [{ title: '创建活动方案', meta: '刚刚 · 你' }],
              },
              '已创建，提交审批后才能发放',
            )
          }
        />
      )}
    </>
  );
}

function NewCoupon({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (f: {
    name: string;
    kind: string;
    target: string;
    value: string;
    budget: number;
    issued: number;
    period: string;
  }) => void;
}) {
  const [f, setF] = useState({
    name: '',
    kind: '满减券',
    target: '全部会员',
    value: '',
    budget: 3000,
    issued: 300,
    period: '11-15 ~ 12-15',
  });
  return (
    <Modal
      title="新建营销券"
      onClose={onClose}
      width={540}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!f.name.trim() || !f.value.trim()}
            onClick={() => {
              onSave({ ...f, name: f.name.trim(), value: f.value.trim() });
              close();
            }}
          >
            创建
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="名称" required full htmlFor="cp-name">
          <input id="cp-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="类型" htmlFor="cp-kind">
          <select id="cp-kind" className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {['满减券', '折扣券', '免费券', '体验卡', '积分'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="面额 / 规则" required htmlFor="cp-val">
          <input
            id="cp-val"
            className="input"
            placeholder="如：满 100 减 20"
            value={f.value}
            onChange={(e) => setF({ ...f, value: e.target.value })}
          />
        </Field>
        <Field label="面向人群" htmlFor="cp-tg">
          <select
            id="cp-tg"
            className="select"
            value={f.target}
            onChange={(e) => setF({ ...f, target: e.target.value })}
          >
            {['全部会员', '全部注册用户', '新注册用户', '银卡会员', '金卡会员', '银发关怀会员'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="有效期" htmlFor="cp-per">
          <input
            id="cp-per"
            className="input"
            value={f.period}
            onChange={(e) => setF({ ...f, period: e.target.value })}
          />
        </Field>
        <Field label="发放数量" htmlFor="cp-n">
          <input
            id="cp-n"
            type="number"
            min={0}
            className="input"
            value={f.issued}
            onChange={(e) => setF({ ...f, issued: Number(e.target.value) })}
          />
        </Field>
        <Field label="预算（元）" htmlFor="cp-b">
          <input
            id="cp-b"
            type="number"
            min={0}
            className="input"
            value={f.budget}
            onChange={(e) => setF({ ...f, budget: Number(e.target.value) })}
          />
        </Field>
      </div>
    </Modal>
  );
}
