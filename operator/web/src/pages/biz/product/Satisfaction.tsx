import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HBars, LineChart } from '../../../components/charts';
import { Card, Field, Modal, Sheet } from '../../../components/ui';
import { COMMUNITIES, communityName, lastDays, PROVIDERS, providerShort, seeded } from '../common';
import {
  FlowStrip,
  KV,
  ListPage,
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
  { value: 'new', label: '低分生成' },
  { value: 'calling', label: '回访中' },
  { value: 'fixing', label: '整改跟进' },
  { value: 'closed', label: '已关闭' },
];
const STATUS: StatusMap = {
  new: ['待回访', 'solid'],
  calling: ['回访中', 'warn'],
  fixing: ['整改中', 'warn'],
  closed: ['已关闭', 'ok'],
};
const LINES = ['物业服务', 'AI 助手', '家政', '维修', '养老'] as const;
const CSAT: Record<string, number> = { 物业服务: 4.1, 'AI 助手': 4.3, 家政: 4.4, 维修: 3.8, 养老: 4.6 };
const REASONS = [
  { name: '上门不准时', value: 38 },
  { name: '价格不透明', value: 27 },
  { name: 'AI 答非所问', value: 24 },
  { name: '态度不好', value: 16 },
  { name: '没解决问题', value: 15 },
  { name: '等待太久', value: 11 },
];

// 近 8 周 NPS
const NPS_TREND = (() => {
  const r = seeded(7);
  const days = lastDays(56);
  return Array.from({ length: 8 }, (_, i) => ({
    label: days[i * 7 + 6],
    NPS: Math.round(28 + i * 1.6 + (r() - 0.5) * 6),
  }));
})();

interface Row {
  id: string;
  line: string;
  community: string;
  resident: string;
  score: number;
  reason: string;
  comment: string;
  provider?: string;
  status: string;
  created: string;
  result?: string;
  log: TimelineItem[];
}

const S: [string, number, string, string, string?][] = [
  ['维修', 2, '上门不准时', '约了上午来，下午三点才到，也没提前说', 'p2'],
  ['AI 助手', 2, 'AI 答非所问', '问医保报销比例，回答了一堆没用的', undefined],
  ['物业服务', 1, '没解决问题', '楼道灯坏了报了三次还没修', undefined],
  ['家政', 3, '价格不透明', '说好的价格到了现场加了材料费', 'p1'],
  ['维修', 2, '价格不透明', '换个零件比外面贵一倍', 'p2'],
  ['养老', 3, '等待太久', '紧急呼叫后 20 分钟才有人回电话', 'p3'],
  ['AI 助手', 1, 'AI 答非所问', '老人说方言识别不了，反复问', undefined],
  ['物业服务', 2, '态度不好', '前台说话很冲', undefined],
  ['维修', 1, '上门不准时', '师傅爽约两次', 'p6'],
  ['家政', 2, '态度不好', '保洁阿姨嫌活多一直抱怨', 'p1'],
  ['物业服务', 3, '等待太久', '电梯报修半天没人来', undefined],
  ['AI 助手', 3, 'AI 答非所问', '问社区活动时间，给的是上周的', undefined],
  ['养老', 2, '上门不准时', '巡访员没按约定时间来', 'p3'],
  ['维修', 2, '没解决问题', '疏通完第二天又堵了', 'p6'],
];
const ORDER = [
  'new',
  'new',
  'new',
  'calling',
  'calling',
  'fixing',
  'fixing',
  'closed',
  'closed',
  'new',
  'calling',
  'closed',
  'fixing',
  'new',
];
const NAMES = ['刘先生', '陈奶奶', '周女士', '吴爷爷', '黄先生', '赵女士', '孙阿姨', '张阿姨'];

function make(): Row[] {
  return S.map(([line, score, reason, comment, provider], i) => {
    const status = ORDER[i];
    const at = STAGES.findIndex((s) => s.value === status);
    const log: TimelineItem[] = [
      { title: `居民打了 ${score} 分，自动生成回访任务`, meta: `11-0${8 - (i % 6)} · 系统`, note: comment },
    ];
    if (at >= 1) log.push({ title: '开始回访', meta: '客服 小林' });
    if (at >= 2)
      log.push({
        title: '回访确认问题属实，转整改',
        meta: '客服 小林',
        note: provider ? `通知${providerShort(provider)}整改` : '通知物业整改',
      });
    if (at >= 3) log.push({ title: '整改完成，居民认可', meta: '客服 小林' });
    return {
      id: `HF-${String(i + 1).padStart(3, '0')}`,
      line,
      community: COMMUNITIES[i % 5].id,
      resident: NAMES[i % NAMES.length],
      score,
      reason,
      comment,
      provider,
      status,
      created: `11-0${8 - (i % 6)}`,
      result: at >= 2 ? '问题属实，已要求整改' : undefined,
      log,
    };
  });
}

/** 满意度：NPS、各业务线评分、低分原因；3 分及以下自动生成回访任务，回访后整改闭环。 */
export default function Satisfaction() {
  const [rows, patch] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const navigate = useNavigate();
  const cur = rows.find((r) => r.id === open);
  const step = (r: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(r.id, { ...change, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);

  return (
    <>
      <ListPage
        title="满意度"
        sub="每单服务结束、每次 AI 对话后都可以打分；3 分及以下自动生成回访任务，回访确认后转整改"
        stats={[
          { label: 'NPS', value: 39, foot: '推荐者 52% − 贬损者 13%' },
          { label: '综合满意度', value: '4.3', unit: '/ 5', foot: '近 30 天 2,816 份评价' },
          { label: '问卷回收', value: '31.4', unit: '%', foot: '服务后推送的评价邀请' },
          {
            label: '待回访',
            value: rows.filter((r) => r.status === 'new').length,
            unit: '件',
            foot: '低分 24 小时内回访',
          },
        ]}
        before={
          <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr)' }}>
            <Card title="NPS 近 8 周">
              <LineChart data={NPS_TREND} x="label" series={[{ key: 'NPS', label: 'NPS' }]} height={190} />
            </Card>
            <Card title="各业务线满意度" hint="5 分制">
              <HBars items={LINES.map((l) => ({ name: l, value: CSAT[l] }))} fmt={(v) => v.toFixed(1)} />
            </Card>
            <Card title="低分原因" hint="近 30 天，件">
              <HBars items={REASONS} />
            </Card>
          </div>
        }
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="低分回访流程"
        tabs={[
          { value: 'all', label: '全部' },
          ...LINES.map((l) => ({ value: l, label: l, filter: (r: Row) => r.line === l })),
        ]}
        search={(r) => `${r.comment} ${r.resident} ${r.reason}`}
        searchHint="搜评价内容、居民"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '评价',
            render: (r) => (
              <>
                <span className="cell-title">{r.comment}</span>
                <span className="cell-sub">
                  {communityName(r.community)} · {r.resident} · {r.created}
                </span>
              </>
            ),
          },
          { title: '业务线', render: (r) => r.line, nowrap: true },
          {
            title: '评分',
            render: (r) => <span className={r.score <= 2 ? 'danger-text' : ''}>{r.score} 分</span>,
            nowrap: true,
          },
          { title: '原因', render: (r) => <Tag tone="soft">{r.reason}</Tag> },
          {
            title: '服务商',
            render: (r) => (r.provider ? providerShort(r.provider) : <span className="muted">—</span>),
            nowrap: true,
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${cur.resident} · ${cur.line}`}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {cur.provider && (
                <button className="btn" onClick={() => navigate('/service/sla')}>
                  看服务商 SLA
                </button>
              )}
              {cur.line === 'AI 助手' && (
                <button className="btn" onClick={() => navigate('/feedback/list')}>
                  去 AI 反馈工单
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'new' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'calling' }, '开始回访', '已开始回访，记得记录结果')}
                >
                  去回访
                </button>
              )}
              {cur.status === 'calling' && (
                <button className="btn primary" onClick={() => setRecording(true)}>
                  记录回访结果
                </button>
              )}
              {cur.status === 'fixing' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'closed' }, '整改完成，居民认可', '已关闭')}
                >
                  整改完成，关闭
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
          </Section>
          <Section title="评价内容">
            <div className="notice-bar">{cur.comment}</div>
            <div className="mt">
              <KV
                items={{
                  评分: `${cur.score} 分`,
                  原因: cur.reason,
                  业务线: cur.line,
                  小区: communityName(cur.community),
                  服务商: cur.provider ? PROVIDERS.find((p) => p.id === cur.provider)?.name : '—',
                  回访结果: cur.result ?? '—',
                }}
              />
            </div>
          </Section>
          <Section title="处理记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state: i === cur.log.length - 1 && cur.status !== 'closed' ? 'now' : 'done',
              }))}
            />
          </Section>
        </Sheet>
      )}
      {cur && recording && (
        <Record
          onClose={() => setRecording(false)}
          onSave={(result, fix) =>
            fix
              ? step(cur, { status: 'fixing', result }, '回访确认问题属实，转整改', '已转整改跟进', result)
              : step(cur, { status: 'closed', result }, '回访已解释清楚，关闭', '已关闭', result)
          }
        />
      )}
    </>
  );
}

function Record({ onClose, onSave }: { onClose: () => void; onSave: (result: string, fix: boolean) => void }) {
  const [result, setResult] = useState('');
  const [fix, setFix] = useState(true);
  return (
    <Modal
      title="记录回访结果"
      onClose={onClose}
      width={480}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!result.trim()}
            onClick={() => {
              onSave(result.trim(), fix);
              close();
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="stack">
        <Field label="居民怎么说" required htmlFor="rv-res">
          <textarea
            id="rv-res"
            className="textarea"
            rows={3}
            value={result}
            onChange={(e) => setResult(e.target.value)}
          />
        </Field>
        <Field label="下一步">
          <div className="row">
            <button className={`btn sm${fix ? ' primary' : ''}`} onClick={() => setFix(true)}>
              问题属实，转整改
            </button>
            <button className={`btn sm${!fix ? ' primary' : ''}`} onClick={() => setFix(false)}>
              已解释清楚，直接关闭
            </button>
          </div>
        </Field>
      </div>
    </Modal>
  );
}
