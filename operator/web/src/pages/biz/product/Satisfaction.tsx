import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { HBars, LineChart } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline } from '../kit';
import { type Ev, left, pct, stagesOf, statusMap, timeline, useAct } from '../live';

interface SatOptions {
  lines: Record<string, string>;
  sources: Record<string, string>;
  low: number;
  revisit_hours: number;
  revisit_tries: number;
  revisit_status: Record<string, string>;
  revisit_stages: string[];
  outcomes: Record<string, string>;
  reasons: string[];
  nps: { promoter: number; detractor: number; sample: number };
}
interface Line {
  name: string;
  count: number;
  avg: number | null;
  good: number | null;
  low: number;
}
interface Overview {
  lines: Record<string, Line>;
  nps: {
    sent: number;
    answered: number;
    promoters: number;
    passives: number;
    detractors: number;
    score: number | null;
  };
  reasons: [string, number][];
  revisits: { total: number; open: number; ontime: number | null; by_outcome: Record<string, number> };
  weeks: {
    week: string;
    avg: number | null;
    good: number | null;
    rated: number;
    nps: number | null;
    answered: number;
  }[];
  days: number;
}
interface Survey {
  id: number;
  source: string;
  line: string;
  line_name: string;
  ref: string;
  resident: string;
  phone: string;
  community: string;
  score: number | null;
  nps: number | null;
  reason: string;
  comment: string;
  answered_at: string;
}
interface Revisit {
  id: number;
  no: string;
  status: string;
  due_at: string;
  late: boolean;
  tries: number;
  result: string;
  outcome: string;
  ticket_id: number | null;
  ticket_no: string | null;
  ticket_status: string | null;
  handler: string;
  created_at: string;
  called_at: string | null;
  closed_at: string | null;
  survey: Survey;
}
interface Detail extends Revisit {
  events: Ev[];
}

const TONES = { new: 'solid', calling: 'warn', ticket: 'warn', closed: 'ok' } as const;

/** 满意度：服务 / AI / 活动评价和 NPS 按业务线汇总，低分按评价文字归原因；≤3 星 24 小时内回访，属实的转客服工单。 */
export default function Satisfaction() {
  const [sp, setSp] = useSearchParams();
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const opts = useLoad(() => api<SatOptions>('/api/sat/options'));
  const ov = useLoad(() => api<Overview>(`/api/sat/overview?days=${days}`), [days]);
  const list = useLoad(() => api<Revisit[]>('/api/sat/revisits'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.revisit_status, TONES);
  const x = ov.data;
  const all = x ? Object.values(x.lines).filter((l) => l.avg != null) : [];
  const n = all.reduce((s, l) => s + l.count, 0);
  const avg = n ? all.reduce((s, l) => s + (l.avg ?? 0) * l.count, 0) / n : null;
  const lowN = all.reduce((s, l) => s + l.low, 0);
  return (
    <>
      <ListPage
        title="满意度"
        live
        sub={`居民自己评的才算（72 小时没评默认好评的不算）；${o.low} 星及以下 ${o.revisit_hours} 小时内回访，确认属实转客服工单，工单办结回访跟着关；NPS 每月 1 日向月活居民抽 ${o.nps.sample * 100}% 推送`}
        actions={
          <Seg
            value={days}
            onChange={setDays}
            items={[
              { value: '7', label: '近 7 天' },
              { value: '30', label: '近 30 天' },
              { value: '90', label: '近 90 天' },
            ]}
          />
        }
        stages={stagesOf(o.revisit_status, o.revisit_stages)}
        stageOf={(r) => r.status}
        flowTitle="回访流程"
        stats={[
          {
            label: '综合满意度',
            value: avg == null ? '—' : avg.toFixed(2),
            unit: '/ 5',
            foot: `${n} 条评价，低分 ${lowN} 条`,
          },
          {
            label: 'NPS',
            value: x?.nps.score ?? '—',
            foot: x
              ? `推送 ${x.nps.sent}，作答 ${x.nps.answered}（推荐 ${x.nps.promoters} / 贬损 ${x.nps.detractors}）`
              : '',
          },
          {
            label: '待回访',
            value: rows.filter((r) => ['new', 'calling'].includes(r.status)).length,
            unit: '条',
            foot: `超时 ${rows.filter((r) => r.late).length} 条`,
          },
          {
            label: '回访及时率',
            value: x ? pct(x.revisits.ontime) : '—',
            foot: x
              ? `属实转工单 ${x.revisits.by_outcome.valid ?? 0}，解释清楚 ${x.revisits.by_outcome.explained ?? 0}`
              : '',
          },
        ]}
        before={x && <Charts x={x} />}
        tabs={[
          { value: 'open', label: '待回访', filter: (r) => ['new', 'calling'].includes(r.status) },
          { value: 'ticket', label: '转工单跟进', filter: (r) => r.status === 'ticket' },
          { value: 'closed', label: '已关闭', filter: (r) => r.status === 'closed' },
          { value: 'all', label: '全部' },
        ]}
        search={(r) => `${r.no} ${r.survey.resident} ${r.survey.community} ${r.survey.comment} ${r.survey.ref}`}
        searchHint="搜居民、小区、评价内容"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '评价',
            render: (r) => (
              <>
                <span className="cell-title">{r.survey.comment || '（没写原因）'}</span>
                <span className="cell-sub">
                  {o.sources[r.survey.source]} · {r.survey.ref}
                </span>
              </>
            ),
          },
          {
            title: '分数',
            render: (r) =>
              r.survey.score != null ? (
                <Tag tone={r.survey.score <= 2 ? 'danger' : 'warn'}>{r.survey.score} 星</Tag>
              ) : (
                <Tag tone="danger">NPS {r.survey.nps}</Tag>
              ),
            nowrap: true,
          },
          { title: '原因', render: (r) => r.survey.reason || '—', nowrap: true },
          {
            title: '居民',
            render: (r) => (
              <>
                {r.survey.resident}
                <span className="cell-sub">{r.survey.community}</span>
              </>
            ),
            nowrap: true,
          },
          {
            title: '时限',
            render: (r) => {
              if (r.status !== 'new') return <span className="sub">{r.handler || '—'}</span>;
              const l = left(r.due_at);
              return l?.over ? <Tag tone="danger">{l.text}</Tag> : <span className="sub">{l?.text}</span>;
            },
            nowrap: true,
          },
          { title: '环节', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && <RevisitSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
    </>
  );
}

function Charts({ x }: { x: Overview }) {
  const lines = Object.entries(x.lines).filter(([, l]) => l.count);
  return (
    <>
      <div className="grid g-2-1">
        <Card title="近 8 周走势" hint="评价数（左轴）· 4 星以上好评率（右轴）；还没有数据的周不画">
          <LineChart
            data={x.weeks
              .filter((w) => w.rated)
              .map((w) => ({ label: w.week.slice(5), 评价数: w.rated, 好评率: w.good ?? 0 }))}
            x="label"
            series={[
              { key: '评价数', label: '评价数' },
              { key: '好评率', label: '好评率', dash: true, right: true },
            ]}
            height={220}
          />
        </Card>
        <Card title="低分原因" hint={`近 ${x.days} 天，按评价文字归类`}>
          {x.reasons.length ? (
            <HBars items={x.reasons.slice(0, 8).map(([name, value]) => ({ name, value }))} />
          ) : (
            <p className="muted small">没有低分</p>
          )}
        </Card>
      </div>
      <Card title="各业务线满意度" hint={`近 ${x.days} 天；客服投诉线用工单办结时的回访满意度`} flush className="mt">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>业务线</th>
                <th className="r">评价数</th>
                <th className="r">平均分</th>
                <th className="r">好评率（4 星以上）</th>
                <th className="r">低分</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(([k, l]) => (
                <tr key={k}>
                  <td>{l.name}</td>
                  <td className="r num">{l.count}</td>
                  <td className="r num">{l.avg?.toFixed(2) ?? '—'}</td>
                  <td className="r num">{pct(l.good)}</td>
                  <td className="r num">{l.low ? <span className="danger-text">{l.low}</span> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function RevisitSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: SatOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/sat/revisits/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [calling, setCalling] = useState(false);
  const x = d.data;
  const s = x?.survey;
  return (
    <Sheet
      title={s ? `${s.resident} · ${s.community}` : '回访'}
      width={620}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.revisit_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {x.ticket_id && (
              <button className="btn" onClick={() => navigate(`/user/complaints?id=${x.ticket_id}`)}>
                看客服工单 {x.ticket_no}
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && ['new', 'calling'].includes(x.status) && (
              <button className="btn primary" onClick={() => setCalling(true)}>
                记录回访
              </button>
            )}
          </>
        )
      }
    >
      {d.error && <LoadError error={d.error} onRetry={d.reload} />}
      {!x || !s ? (
        !d.error && <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={stagesOf(o.revisit_status, o.revisit_stages)} current={x.status} />
            {x.late && <div className="notice-bar danger mt">已超过 {o.revisit_hours} 小时回访时限</div>}
            {x.status === 'ticket' && (
              <div className="notice-bar mt">已转客服工单 {x.ticket_no}，工单办结后这条回访自动关闭</div>
            )}
          </Section>
          <Section title="评价内容">
            <KV
              items={{
                来源: `${o.sources[s.source]} · ${s.ref}`,
                业务线: s.line_name || '—',
                分数: s.score != null ? `${s.score} 星` : `NPS ${s.nps} 分`,
                原因: s.reason || '—',
                评价: s.comment || '（没写原因）',
                居民: `${s.resident} · ${s.phone}`,
                评价时间: dt(s.answered_at),
                回访时限: dt(x.due_at),
              }}
            />
          </Section>
          {x.result && (
            <Section title="回访结果">
              <KV
                items={{
                  结果: x.outcome ? o.outcomes[x.outcome] : '—',
                  居民怎么说: x.result,
                  回访人: x.handler || '—',
                  未接通: x.tries ? `${x.tries} 次` : '无',
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {calling && x && (
        <CallModal
          o={o}
          tries={x.tries}
          onClose={() => setCalling(false)}
          onOk={(b) => act(`/api/sat/revisits/${id}/call`, b, '已记录')}
        />
      )}
    </Sheet>
  );
}

function CallModal({
  o,
  tries,
  onClose,
  onOk,
}: {
  o: SatOptions;
  tries: number;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const [reached, setReached] = useState<'yes' | 'no'>('yes');
  const [outcome, setOutcome] = useState('explained');
  const [result, setResult] = useState('');
  return (
    <Modal
      title="记录回访结果"
      width={480}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={reached === 'yes' && !result.trim()}
            onClick={async () => {
              if ((await onOk({ reached: reached === 'yes', outcome, result })) !== undefined) close();
            }}
          >
            确定
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="电话接通了吗" full>
          <Seg
            value={reached}
            onChange={setReached}
            items={[
              { value: 'yes', label: '接通了' },
              { value: 'no', label: '没接通' },
            ]}
          />
        </Field>
        {reached === 'yes' ? (
          <>
            <Field label="下一步" full>
              <Seg
                value={outcome}
                onChange={setOutcome}
                items={[
                  { value: 'explained', label: '已解释清楚，关闭' },
                  { value: 'valid', label: '问题属实，转客服工单' },
                ]}
              />
            </Field>
            <Field label="居民怎么说" required full>
              <textarea className="textarea" rows={3} value={result} onChange={(e) => setResult(e.target.value)} />
            </Field>
          </>
        ) : (
          <p className="muted small">
            第 {tries + 1} 次没接通；{o.revisit_tries} 次没接通自动关闭。
          </p>
        )}
      </div>
    </Modal>
  );
}
