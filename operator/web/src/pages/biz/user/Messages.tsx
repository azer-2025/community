import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Card, Field, Modal, Sheet, Switch, useToast } from '../../../components/ui';
import {
  FlowStrip,
  KV,
  ListPage,
  Meter,
  Section,
  type Stage,
  Status,
  type StatusMap,
  Tag,
  Timeline,
  type TimelineItem,
  useRows,
} from '../kit';

const STAGES: Stage[] = [
  { value: 'draft', label: '草稿' },
  { value: 'review', label: '待审核' },
  { value: 'scheduled', label: '已排期' },
  { value: 'sending', label: '发送中' },
  { value: 'done', label: '已完成' },
];
const STATUS: StatusMap = {
  draft: ['草稿', 'dim'],
  review: ['待审核', 'solid'],
  scheduled: ['已排期', 'soft'],
  sending: ['发送中', 'warn'],
  done: ['已完成', 'ok'],
};
const CHANNELS = ['App 推送', '短信', '公众号', '小区大屏', '智能体主动问候'] as const;
const AUDIENCES = [
  { name: '全部已注册居民', size: 6528 },
  { name: '80 岁以上独居老人', size: 214 },
  { name: '近 30 天未登录用户', size: 1840 },
  { name: '会员即将到期（7 天内）', size: 96 },
  { name: '澍园小区全体住户', size: 1032 },
  { name: '有学龄儿童家庭', size: 688 },
  { name: '家政服务老客户', size: 412 },
  { name: '江景苑 3 栋住户', size: 118 },
];

interface Row {
  id: string;
  title: string;
  channel: string;
  audience: string;
  size: number;
  time: string;
  content: string;
  status: string;
  delivered: number;
  opened: number;
  creator: string;
  log: TimelineItem[];
}

const SAMPLES: [string, string, number, string, string][] = [
  ['11 月 12 日停水通知', '小区大屏', 4, '11-11 18:00', '11 月 12 日 9:00-15:00 澍园小区全区停水检修，请提前储水。'],
  ['冬季燃气安全提醒', '短信', 1, '11-10 10:00', '入冬用气增多，请检查燃气软管，发现异味先关阀开窗再打电话。'],
  ['高龄津贴申领提醒', '智能体主动问候', 1, '11-08 09:30', '您好，本月高龄津贴已可申领，需要我帮您预约社区办理吗？'],
  ['会员续费提醒', 'App 推送', 3, '11-08 20:00', '您的居民会员 7 天后到期，续费享 9 折。'],
  ['周末邻里节报名', '公众号', 0, '11-07 12:00', '本周六澍园小区邻里节，现场有义剪、量血压、旧物交换。'],
  ['召回：好久不见', 'App 推送', 2, '11-06 19:30', '社区新上线管道疏通、跑腿代办，点击看看。'],
  ['暑托班满意度问卷', '短信', 5, '11-05 16:00', '请为暑期托管服务打个分，1 分钟完成。'],
  ['银发义诊预约', '智能体主动问候', 1, '11-12 08:30', '下周二社区卫生服务中心上门义诊，需要帮您预约吗？'],
  ['垃圾分类积分兑换', '小区大屏', 4, '11-13 08:00', '积分可兑换米面油，本月 20 日截止。'],
  ['家政保洁 8 折券', 'App 推送', 6, '11-14 10:00', '老客户专享：家政保洁次卡 8 折券已发到账户。'],
  ['电梯年检通知', '短信', 7, '11-15 09:00', '3 栋电梯 11 月 16 日年检，暂停使用半天。'],
  ['防诈骗提醒', '公众号', 0, '11-04 10:00', '近期有冒充物业收费的诈骗电话，物业不会电话要求转账。'],
  ['寒潮降温提醒', '智能体主动问候', 1, '11-09 07:30', '明天降温 8 度，记得添衣，药品备足。'],
  ['11 月物业账单', 'App 推送', 0, '11-03 09:00', '11 月物业费账单已生成，可在 App 内缴纳。'],
];
const ORDER = [
  'scheduled',
  'scheduled',
  'sending',
  'done',
  'done',
  'done',
  'done',
  'review',
  'review',
  'draft',
  'draft',
  'done',
  'sending',
  'done',
];

function make(): Row[] {
  return SAMPLES.map(([title, channel, a, time, content], i) => {
    const status = ORDER[i];
    const sent = ['sending', 'done'].includes(status);
    const size = AUDIENCES[a].size;
    const log: TimelineItem[] = [{ title: '创建触达任务', meta: '李运营' }];
    if (status !== 'draft') log.push({ title: '提交审核', meta: '李运营' });
    if (['scheduled', 'sending', 'done'].includes(status))
      log.push({ title: '审核通过，已排期', meta: '陈静', note: `定时 ${time}` });
    if (sent) log.push({ title: '开始发送', meta: time });
    if (status === 'done') log.push({ title: '发送完成', meta: time });
    return {
      id: `CD-${String(i + 1).padStart(3, '0')}`,
      title,
      channel,
      audience: AUDIENCES[a].name,
      size,
      time,
      content,
      status,
      delivered: sent ? Math.round(size * (status === 'done' ? 0.96 - (i % 4) / 100 : 0.48)) : 0,
      opened: sent ? Math.round(size * (channel === '短信' ? 0.71 : 0.32 + (i % 5) / 25)) : 0,
      creator: '李运营',
      log,
    };
  });
}

/** 消息触达：通知、提醒、营销按人群包发出去；先审核再排期，受频控规则约束。 */
export default function Messages() {
  const [rows, patch, add] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [rules, setRules] = useState({ daily: true, night: true, elder: true, unsub: true });
  const toast = useToast();
  const cur = rows.find((r) => r.id === open);
  const step = (r: Row, status: string, title: string, msg: string) =>
    patch(r.id, { status, log: [...r.log, { title, meta: '刚刚 · 你' }] }, msg);
  const done = rows.filter((r) => r.status === 'done');
  const rate = (k: 'delivered' | 'opened') =>
    done.reduce((s, r) => s + r[k], 0) /
    Math.max(
      1,
      done.reduce((s, r) => s + r.size, 0),
    );
  const rule = (k: keyof typeof rules, on: boolean, text: string) => {
    setRules({ ...rules, [k]: on });
    toast(`${on ? '已开启' : '已关闭'}：${text}`);
  };

  return (
    <>
      <ListPage
        title="消息触达"
        sub="停水停电通知、服务提醒、营销活动按人群包发出；每条都要审核，发送受频控规则约束"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 新建触达
          </button>
        }
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="触达流程"
        stats={[
          { label: '本月触达', value: '2.1 万', unit: '人次', foot: `${rows.length} 个任务` },
          { label: '送达率', value: (rate('delivered') * 100).toFixed(1), unit: '%', foot: '短信、推送合计' },
          { label: '打开率', value: (rate('opened') * 100).toFixed(1), unit: '%', foot: '短信按阅读回执估算' },
          { label: '被频控拦下', value: 326, unit: '条', foot: '超每日上限或夜间' },
        ]}
        before={
          <Card title="频控规则" hint="对所有触达任务生效">
            <div className="grid g4">
              {(
                [
                  ['daily', '每人每天最多 3 条', '营销类每人每周最多 2 条，通知类不受限'],
                  ['night', '夜间 22:00-8:00 不发', '停水停电等紧急通知除外'],
                  ['elder', '75 岁以上老人只发语音', '短信、推送改为智能音箱语音播报'],
                  ['unsub', '退订后不再发营销', '回复 TD 或在 App 里关闭'],
                ] as const
              ).map(([k, t, d]) => (
                <div key={k} className="row" style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <b>{t}</b>
                    <div className="muted small">{d}</div>
                  </div>
                  <Switch on={rules[k]} label={t} onChange={(v) => rule(k, v, t)} />
                </div>
              ))}
            </div>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...CHANNELS.map((c) => ({ value: c, label: c, filter: (r: Row) => r.channel === c })),
        ]}
        search={(r) => `${r.title} ${r.audience}`}
        searchHint="搜标题、人群"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '触达任务',
            render: (r) => (
              <>
                <span className="cell-title">{r.title}</span>
                <span className="cell-sub">{r.channel}</span>
              </>
            ),
          },
          {
            title: '目标人群',
            render: (r) => (
              <>
                {r.audience}
                <span className="cell-sub">{r.size.toLocaleString('zh-CN')} 人</span>
              </>
            ),
          },
          { title: '发送时间', render: (r) => r.time, nowrap: true },
          {
            title: '送达率',
            render: (r) =>
              r.delivered ? <Meter value={r.delivered} max={r.size} /> : <span className="muted">—</span>,
          },
          {
            title: '打开率',
            render: (r) => (r.opened ? <Meter value={r.opened} max={r.size} /> : <span className="muted">—</span>),
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.title}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'draft' && (
                <button className="btn primary" onClick={() => step(cur, 'review', '提交审核', '已提交审核')}>
                  提交审核
                </button>
              )}
              {cur.status === 'review' && (
                <>
                  <button className="btn" onClick={() => step(cur, 'draft', '审核退回修改', '已退回草稿')}>
                    退回修改
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => step(cur, 'scheduled', '审核通过，已排期', '已排期，到点自动发送')}
                  >
                    审核通过
                  </button>
                </>
              )}
              {cur.status === 'scheduled' && (
                <button className="btn danger" onClick={() => step(cur, 'draft', '撤回排期', '已撤回，未发送')}>
                  撤回
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="发送内容">
            <div className="notice-bar">{cur.content}</div>
            <div className="mt">
              <KV
                items={{
                  渠道: cur.channel,
                  目标人群: `${cur.audience}（${cur.size.toLocaleString('zh-CN')} 人）`,
                  发送时间: `2026-${cur.time}`,
                  创建人: cur.creator,
                  频控:
                    rules.elder && ['短信', 'App 推送'].includes(cur.channel) ? (
                      <Tag tone="soft">老人改语音播报</Tag>
                    ) : (
                      '照常发送'
                    ),
                  送达: cur.delivered ? `${cur.delivered.toLocaleString('zh-CN')} 人` : '—',
                  打开: cur.opened ? `${cur.opened.toLocaleString('zh-CN')} 人` : '—',
                }}
              />
            </div>
          </Section>
          <Section title="处理记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state: i === cur.log.length - 1 && cur.status !== 'done' ? 'now' : 'done',
              }))}
            />
          </Section>
        </Sheet>
      )}
      {creating && (
        <NewTask
          onClose={() => setCreating(false)}
          onSave={(f) => {
            const a = AUDIENCES.find((x) => x.name === f.audience) ?? AUDIENCES[0];
            add(
              {
                id: `CD-${String(rows.length + 1).padStart(3, '0')}`,
                ...f,
                size: a.size,
                status: 'draft',
                delivered: 0,
                opened: 0,
                creator: '你',
                log: [{ title: '创建触达任务', meta: '刚刚 · 你' }],
              },
              '已存为草稿，提交审核后才会发送',
            );
          }}
        />
      )}
    </>
  );
}

function NewTask({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (f: { title: string; channel: string; audience: string; time: string; content: string }) => void;
}) {
  const [f, setF] = useState({
    title: '',
    channel: CHANNELS[0] as string,
    audience: AUDIENCES[0].name,
    date: '2026-11-12',
    clock: '10:00',
    content: '',
  });
  const night = Number(f.clock.slice(0, 2)) >= 22 || Number(f.clock.slice(0, 2)) < 8;
  return (
    <Modal
      title="新建触达"
      onClose={onClose}
      width={580}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!f.title.trim() || !f.content.trim()}
            onClick={() => {
              onSave({
                title: f.title.trim(),
                channel: f.channel,
                audience: f.audience,
                time: `${f.date.slice(5)} ${f.clock}`,
                content: f.content.trim(),
              });
              close();
            }}
          >
            存为草稿
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="标题" required full htmlFor="m-title">
          <input
            id="m-title"
            className="input"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </Field>
        <Field label="渠道" htmlFor="m-ch">
          <select
            id="m-ch"
            className="select"
            value={f.channel}
            onChange={(e) => setF({ ...f, channel: e.target.value })}
          >
            {CHANNELS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="目标人群" htmlFor="m-aud">
          <select
            id="m-aud"
            className="select"
            value={f.audience}
            onChange={(e) => setF({ ...f, audience: e.target.value })}
          >
            {AUDIENCES.map((a) => (
              <option key={a.name} value={a.name}>
                {a.name}（{a.size} 人）
              </option>
            ))}
          </select>
        </Field>
        <Field label="发送日期" htmlFor="m-date">
          <input
            id="m-date"
            type="date"
            className="input"
            value={f.date}
            onChange={(e) => setF({ ...f, date: e.target.value })}
          />
        </Field>
        <Field label="发送时间" htmlFor="m-clock" help={night ? '夜间时段，除紧急通知外会被频控拦下' : undefined}>
          <input
            id="m-clock"
            type="time"
            className="input"
            value={f.clock}
            onChange={(e) => setF({ ...f, clock: e.target.value })}
          />
        </Field>
        <Field label="内容" required full htmlFor="m-content">
          <textarea
            id="m-content"
            className="textarea"
            rows={3}
            value={f.content}
            onChange={(e) => setF({ ...f, content: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
