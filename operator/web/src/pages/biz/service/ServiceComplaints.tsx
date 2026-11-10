import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, yuan } from '../kit';
import { type Ev, FormButton, ReasonButton, type ServiceOptions, statusMap, timeline, useAct } from '../live';

interface Complaint {
  id: number;
  order_id: number;
  order_no: string;
  service: string;
  community: string;
  resident: string;
  amount: number;
  provider: string;
  source: string;
  content: string;
  status: string;
  liability: string | null;
  compensation: number;
  judge_note: string;
  created_at: string;
  judged_at: string | null;
  bill_id: number | null;
  ticket_id: number | null;
  ticket_no: string | null;
}
interface Detail extends Complaint {
  events: Ev[];
  order_events: Ev[];
}

const STAGES = [
  { value: 'open', label: '受理 · 待判责' },
  { value: 'rectify', label: '服务商整改' },
  { value: 'closed', label: '整改结案' },
];
const TONES = { open: 'danger', rectify: 'warn', closed: 'ok' } as const;

/** 投诉处理：超时、差评、客服分派来的居民投诉 → 判责 → 服务商整改（赔付从分润扣）→ 结案；结案后客服工单自动进回访。 */
export default function ServiceComplaints() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<ServiceOptions>('/api/service/options'));
  const list = useLoad(() => api<Complaint[]>('/api/service/complaints'));
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.complaint_status, TONES);
  const judged = rows.filter((r) => r.liability);
  return (
    <>
      <ListPage
        live
        title="投诉处理"
        sub="服务单超时转投诉、≤2 星差评自动转、客服分派过来的居民投诉都到这里；判服务商责任的要整改，赔付在下一期分润里扣；结案后由客服回访居民"
        stages={STAGES}
        stageOf={(r) => r.status}
        flowTitle="处理流程"
        stats={[
          { label: '待判责', value: rows.filter((r) => r.status === 'open').length, unit: '起' },
          { label: '整改中', value: rows.filter((r) => r.status === 'rectify').length, unit: '起' },
          {
            label: '服务商责任占比',
            value: judged.length
              ? `${Math.round((judged.filter((r) => r.liability === 'provider').length / judged.length) * 100)}%`
              : '—',
            foot: `已判责 ${judged.length} 起`,
          },
          {
            label: '待从分润扣的赔付',
            value: yuan(rows.filter((r) => r.compensation && !r.bill_id).reduce((s, r) => s + r.compensation, 0)),
            foot: `已扣 ${yuan(rows.filter((r) => r.bill_id).reduce((s, r) => s + r.compensation, 0))}`,
          },
        ]}
        before={
          <Card title="判责规则">
            <KV
              items={{
                服务商责任: '进入整改；赔付居民的钱（0～订单金额 3 倍）从这家服务商下一张没发出的分润单里扣',
                居民原因: '直接结案，不赔付',
                平台原因: '直接结案，平台自己承担，不扣服务商',
                无法判定: '直接结案，不赔付；可以回访后再登记',
                对SLA的影响: '所有投诉（不管判谁的责）都计入当月「投诉率」',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...Object.entries(o.complaint_sources).map(([k, v]) => ({
            value: k,
            label: v,
            filter: (r: Complaint) => r.source === k,
          })),
        ]}
        search={(r) => `${r.order_no} ${r.provider} ${r.content} ${r.community}`}
        searchHint="搜单号、服务商、内容"
        rows={rows}
        onRow={(r) => setSp({ id: String(r.id) }, { replace: true })}
        columns={[
          {
            title: '投诉',
            render: (r) => (
              <>
                <span className="cell-title">{r.content}</span>
                <span className="cell-sub">
                  #{r.id} · {r.service} · {r.community} {r.resident}
                </span>
              </>
            ),
          },
          { title: '服务商', render: (r) => r.provider, nowrap: true },
          { title: '来源', render: (r) => <span className="sub">{o.complaint_sources[r.source]}</span>, nowrap: true },
          { title: '登记', render: (r) => <span className="sub">{dt(r.created_at)}</span>, nowrap: true },
          {
            title: '判责',
            render: (r) => (r.liability ? o.liability[r.liability] : '—'),
            nowrap: true,
          },
          {
            title: '赔付',
            render: (r) =>
              r.compensation ? (
                <span>
                  {yuan(r.compensation)} {r.bill_id ? <Tag tone="ok">已扣</Tag> : <Tag tone="warn">待扣</Tag>}
                </span>
              ) : (
                '—'
              ),
            nowrap: true,
          },
          { title: '状态', render: (r) => <Status map={S} value={r.status} /> },
        ]}
      />
      {open && <ComplaintSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={list.reload} />}
    </>
  );
}

function ComplaintSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: ServiceOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/service/complaints/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  return (
    <Sheet
      title={x ? `投诉 #${x.id}` : '投诉'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.complaint_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/service/dispatch?id=${x.order_id}`)}>
              看服务单
            </button>
            {x.ticket_id && (
              <button className="btn" onClick={() => navigate(`/user/complaints?id=${x.ticket_id}`)}>
                看客服工单
              </button>
            )}
            {x.bill_id && (
              <button className="btn" onClick={() => navigate(`/finance/profit?id=${x.bill_id}`)}>
                看分润单
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'open' && (
              <FormButton
                label="判责"
                title="判责"
                primary
                hint={`服务商责任才能赔付，最多订单金额 3 倍（${yuan(x.amount * 3)}）。赔付从下一张没发出的分润单扣。`}
                fields={[
                  { key: 'liability', label: '判责结果', type: 'select', options: Object.entries(o.liability) },
                  { key: 'compensation', label: '赔付居民（元）', type: 'number', init: '0' },
                  { key: 'note', label: '判责依据', type: 'textarea' },
                ]}
                onOk={(v) =>
                  act(
                    `/api/service/complaints/${id}/judge`,
                    { liability: v.liability, compensation: Number(v.compensation) || 0, note: v.note },
                    '已判责',
                  )
                }
              />
            )}
            {me.can_write && x.status === 'rectify' && (
              <ReasonButton
                label="整改完成，结案"
                title="结案"
                text="写服务商的整改结果。结案后客服工单自动进「待回访」，由客服回访居民。"
                need="整改结果"
                primary
                onOk={(r) => act(`/api/service/complaints/${id}/close`, { note: r }, '已结案')}
              />
            )}
          </>
        )
      }
    >
      {!x ? (
        <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={x.status} />
          </Section>
          <Section title="投诉">
            <div className="notice-bar">{x.content}</div>
            <div className="mt">
              <KV
                items={{
                  来源: o.complaint_sources[x.source],
                  客服工单: x.ticket_no ? <span className="mono">{x.ticket_no}</span> : '—',
                  服务商: x.provider,
                  服务单: <span className="mono">{x.order_no}</span>,
                  服务: `${x.service} · ${yuan(x.amount)}`,
                  居民: `${x.resident} · ${x.community}`,
                  判责: x.liability ? o.liability[x.liability] : '待判',
                  赔付: x.compensation
                    ? `${yuan(x.compensation)}（${x.bill_id ? '已从分润扣' : '等下一期分润扣'}）`
                    : '无',
                  判责依据: x.judge_note || '—',
                }}
              />
            </div>
          </Section>
          <Section title="投诉处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
          <Section title="服务单经过">
            <Timeline items={timeline(x.order_events, dt).map((t) => ({ ...t, state: 'done' }))} />
          </Section>
        </>
      )}
    </Sheet>
  );
}
