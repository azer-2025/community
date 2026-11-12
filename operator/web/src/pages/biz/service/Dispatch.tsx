import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, yuan } from '../kit';
import {
  type Ev,
  FormButton,
  left,
  ReasonButton,
  type ServiceOptions,
  stagesOf,
  statusMap,
  timeline,
  useAct,
} from '../live';

interface Order {
  id: number;
  no: string;
  community: string;
  resident: string;
  /** 居民在居民端真下的单（D-115），不是演示数据 */
  from_hub: boolean;
  address: string;
  service: string;
  category: string;
  amount: number;
  mode: string;
  status: string;
  need_manual: boolean;
  provider: string | null;
  appointment_at: string;
  deadline_at: string | null;
  overdue: boolean;
  created_at: string;
  late_arrival: boolean;
  late_finish: boolean;
  urges: number;
  rating: number | null;
  comment: string;
  cancel_reason: string;
  attempts: number;
}
interface Candidate {
  id: number;
  name: string;
  grade: string;
  trial: boolean;
  rating: number;
  load: number;
  capacity: number;
  score: number | null;
  block: string;
  soft: string;
}
interface Detail extends Order {
  events: Ev[];
  candidates: Candidate[];
  complaints: { id: number; status: string; content: string; liability: string | null; compensation: number }[];
}
interface Stats {
  today: number;
  today_amount: number;
  accept_rate: number | null;
  avg_wait: number | null;
  overdue: number;
  manual: number;
  active: number;
}

const TONES = {
  unpaid: 'dim', // 居民端下单还没付款（D-230）
  created: 'soft',
  dispatched: 'solid',
  accepted: 'solid',
  serving: 'warn',
  finished: 'warn',
  checked: 'warn',
  closed: 'ok',
  cancelled: 'dim',
} as const;

/** 派单履约：居民下单 → 派单 → 接单 → 上门 → 完工 → 验收 → 评价。数据和规则都在后端，超时到点自动处理。 */
export default function Dispatch() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<ServiceOptions>('/api/service/options'));
  const list = useLoad(() => api<Order[]>('/api/service/orders'));
  const stats = useLoad(() => api<Stats>('/api/service/stats'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  const reload = () => {
    list.reload();
    stats.reload();
  };
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const S = statusMap(o.order_status, TONES);
  const st = stats.data;
  const rows = list.data;

  return (
    <>
      <ListPage
        title="派单履约"
        live
        sub="居民下单后系统按等级、评分、在手单量自动派；每个环节有时限，到点系统自动改派 / 验收 / 好评，上门和完工超时要人工催单或改派"
        actions={<NewOrder o={o} done={reload} />}
        stages={stagesOf(o.order_status, o.order_stages)}
        stageOf={(r) => r.status}
        flowTitle="履约流程"
        stats={[
          { label: '今日订单', value: st?.today ?? '—', unit: '单', foot: st ? `流水 ${yuan(st.today_amount)}` : '' },
          {
            label: '今日接单率',
            value: st?.accept_rate == null ? '—' : `${Math.round(st.accept_rate * 100)}%`,
            foot: st?.avg_wait == null ? '' : `平均 ${st.avg_wait} 分钟接单`,
          },
          { label: '在途订单', value: st?.active ?? '—', unit: '单', foot: '还没完成评价的' },
          {
            label: '超时 / 待人工',
            value: st ? `${st.overdue} / ${st.manual}` : '—',
            foot: '超时要催单或改派；派不出去的要人工指派',
          },
        ]}
        before={<Rules o={o} />}
        tabs={[
          { value: 'active', label: '进行中', filter: (r) => !['closed', 'cancelled'].includes(r.status) },
          { value: 'over', label: '已超时', filter: (r) => r.overdue },
          { value: 'manual', label: '待人工指派', filter: (r) => r.status === 'created' && r.need_manual },
          { value: 'closed', label: '已完成', filter: (r) => r.status === 'closed' },
          { value: 'cancelled', label: '已取消', filter: (r) => r.status === 'cancelled' },
          { value: 'all', label: '全部' },
        ]}
        search={(r) => `${r.no} ${r.service} ${r.provider ?? ''} ${r.community} ${r.resident}`}
        searchHint="搜单号、服务、服务商、小区"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '服务',
            render: (r) => (
              <>
                <span className="cell-title">{r.service}</span>
                <span className="cell-sub mono">{r.no}</span>
              </>
            ),
          },
          {
            title: '小区 / 居民',
            render: (r) => (
              <>
                {r.community}
                {r.from_hub && <span className="tag soft">居民端</span>}
                <span className="cell-sub">{r.resident}</span>
              </>
            ),
            nowrap: true,
          },
          {
            title: '服务商',
            render: (r) =>
              r.provider ??
              (r.need_manual ? <Tag tone="danger">待人工指派</Tag> : <span className="muted">派单中</span>),
            nowrap: true,
          },
          { title: '派单方式', render: (r) => <span className="sub">{o.modes[r.mode]}</span>, nowrap: true },
          { title: '下单', render: (r) => <span className="sub">{dt(r.created_at)}</span>, nowrap: true },
          { title: '环节', render: (r) => <Status map={S} value={r.status} /> },
          {
            title: '时限',
            render: (r) => {
              const l = left(r.deadline_at);
              if (!l || ['closed', 'cancelled'].includes(r.status))
                return r.rating ? <span className="sub">{r.rating} 星</span> : '—';
              return l.over ? <Tag tone="danger">{l.text}</Tag> : <span className="sub">{l.text}</span>;
            },
            nowrap: true,
          },
          { title: '金额', render: (r) => yuan(r.amount), align: 'r' },
        ]}
      />
      {open && <OrderSheet id={open} o={o} onClose={() => setOpen(null)} changed={reload} />}
    </>
  );
}

function Rules({ o }: { o: ServiceOptions }) {
  const w = Object.entries(o.grade_weight)
    .map(([g, v]) => `${g} ×${v}`)
    .join('、');
  return (
    <Card title="派单规则" hint="后端按这些规则执行">
      <KV
        items={{
          派给谁: '同品类、已入驻上线、覆盖该小区、证照有效、没暂停、没满单的服务商里，得分最高的',
          派单得分: `等级权重（${w}；试运营再 ×0.5）× 评分 / 5 × 手上越空越高`,
          资质: '企业证照过期 / 不通过 → 整个服务商停派；从业人员证照过期 → 这个人停岗，在手上限 -1；换新证后自动恢复',
          接单时限: `${o.step_limit.dispatched} 分钟。超时自动改派下一家，最多 2 次，再不行转人工指派`,
          上门时限: '约定上门时间；超过算迟到，进 SLA「准时上门率」',
          服务时限: '标准服务时长 × 1.5；超过算完工超时',
          验收和评价: `居民 ${o.step_limit.finished / 60} 小时不验收自动验收，${o.step_limit.checked / 60} 小时不评价默认 5 星`,
          差评和投诉: '≤ 2 星自动转投诉；超时单可以手动转投诉，判服务商责任的赔付从分润扣',
        }}
      />
    </Card>
  );
}

function NewOrder({ o, done }: { o: ServiceOptions; done: () => void }) {
  const { act } = useAct(done);
  const navigate = useNavigate();
  return (
    <FormButton
      label="模拟居民下单"
      title="模拟居民下单"
      primary
      hint="自动派：下单就按规则派；抢单：进抢单池，10 分钟没人抢转系统派；人工指派：等运营指派。"
      fields={[
        {
          key: 'community_id',
          label: '小区',
          type: 'select',
          options: o.communities.map((c) => [String(c.id), c.name]),
        },
        {
          key: 'service',
          label: '服务',
          type: 'select',
          options: Object.entries(o.services).map(([k, v]) => [k, `${k}（${v.category} · ¥${v.price}）`]),
        },
        { key: 'resident', label: '居民', init: '王阿姨' },
        { key: 'appoint_in', label: '约多少分钟后上门', type: 'number', init: '120' },
        { key: 'mode', label: '派单方式', type: 'select', options: Object.entries(o.modes) },
      ]}
      onOk={(v) =>
        act<{ id: number }>(
          '/api/service/orders',
          { ...v, community_id: Number(v.community_id), appoint_in: Number(v.appoint_in) },
          '已下单',
        ).then((r) => {
          if (r) navigate(`/service/dispatch?id=${r.id}`, { replace: true });
          return r;
        })
      }
    />
  );
}

function OrderSheet({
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
  const d = useLoad(() => api<Detail>(`/api/service/orders/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/service/orders/${id}/${a}`;
  const can = me.can_write;
  const openComplaint = x?.complaints.find((c) => c.status !== 'closed');
  const l = x ? left(x.deadline_at) : null;
  return (
    <Sheet
      title={x ? x.service : '服务单'}
      width={680}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.order_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {can && <Simulate x={x} act={act} path={path} />}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && x.status === 'created' && (
              <button className="btn primary" onClick={() => act(path('dispatch'), {}, '已按规则派单')}>
                系统派单
              </button>
            )}
            {can && ['dispatched', 'accepted', 'serving'].includes(x.status) && (
              <button className="btn" onClick={() => act(path('urge'), {}, '已催单')}>
                催单
              </button>
            )}
            {can && ['dispatched', 'accepted'].includes(x.status) && (
              <FormButton
                label="改派"
                title="改派给别的服务商"
                fields={[
                  {
                    key: 'provider_id',
                    label: '改派给',
                    type: 'select',
                    options: [
                      ['', '系统按规则重新派'],
                      ...x.candidates
                        .filter((c) => !c.block && c.name !== x.provider)
                        .map((c) => [String(c.id), `${c.name}（${c.grade} 级）`] as [string, string]),
                    ],
                  },
                  { key: 'reason', label: '原因', type: 'textarea' },
                ]}
                hint="原服务商记一次，这单不再自动派给它。"
                onOk={(v) =>
                  act(path('reassign'), { provider_id: Number(v.provider_id) || null, reason: v.reason }, '已改派')
                }
              />
            )}
            {can && x.provider && !openComplaint && x.status !== 'cancelled' && (
              <ReasonButton
                label="转投诉"
                title="转到投诉处理"
                text={x.overdue ? '这单已超时，会记为「超时转投诉」。' : '记为居民投诉，到投诉处理判责。'}
                need="投诉内容"
                onOk={(r) => act(path('complain'), { reason: r }, '已转投诉')}
              />
            )}
            {can && ['created', 'dispatched', 'accepted'].includes(x.status) && (
              <ReasonButton
                label="取消订单"
                title="取消订单"
                text={`上门前取消，全额退款 ${yuan(x.amount)}。`}
                danger
                onOk={(r) => act(path('cancel'), { reason: r }, '已取消并退款')}
              />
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
              stages={stagesOf(o.order_status, o.order_stages)}
              current={x.status === 'cancelled' ? (x.provider ? 'accepted' : 'created') : x.status}
              failed={x.status === 'cancelled' || x.overdue}
            />
            {x.status === 'cancelled' && <div className="notice-bar mt">已取消：{x.cancel_reason}</div>}
            {x.overdue && l && (
              <div className="notice-bar danger mt">
                {o.order_status[x.status]}已{l.text}
                {o.auto_on_timeout[x.status] && !x.need_manual
                  ? `，系统会自动处理：${o.auto_on_timeout[x.status]}`
                  : '，需要人工处理'}
              </div>
            )}
            {x.need_manual && x.status === 'created' && (
              <div className="notice-bar danger mt">系统派不出去，需要人工指派（下面的候选里选一家）</div>
            )}
          </Section>
          <Section title="订单">
            <KV
              items={{
                单号: <span className="mono">{x.no}</span>,
                居民: `${x.resident} · ${x.community} ${x.address}`,
                服务: `${x.service}（${x.category}）`,
                金额: yuan(x.amount),
                派单方式: o.modes[x.mode],
                服务商: x.provider ?? '—',
                下单: dt(x.created_at),
                约定上门: dt(x.appointment_at),
                当前时限: l && !['closed', 'cancelled'].includes(x.status) ? l.text : '—',
                催单: x.urges ? `${x.urges} 次` : '无',
                迟到: x.late_arrival ? '是' : '否',
                评价: x.rating ? `${x.rating} 星 ${x.comment}` : '—',
              }}
            />
          </Section>
          {x.candidates.length > 0 && (
            <Section title="派单候选" extra={<span className="muted small">得分高的优先；灰色是派不了的</span>}>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>服务商</th>
                      <th>等级</th>
                      <th className="r">评分</th>
                      <th className="r">在手</th>
                      <th className="r">得分</th>
                      <th>说明</th>
                      {can && x.status === 'created' && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {x.candidates.map((c) => (
                      <tr key={c.id} style={c.block ? { opacity: 0.5 } : undefined}>
                        <td className="nowrap">
                          {c.name}
                          {c.name === x.provider && (
                            <>
                              {' '}
                              <Tag tone="solid">当前</Tag>
                            </>
                          )}
                        </td>
                        <td className="nowrap">
                          {c.grade}
                          {c.trial && (
                            <>
                              {' '}
                              <Tag tone="warn">试运营</Tag>
                            </>
                          )}
                        </td>
                        <td className="r">{c.rating}</td>
                        <td className="r">
                          {c.load}/{c.capacity}
                        </td>
                        <td className="r">{c.score ?? '—'}</td>
                        <td className="sub small">{c.block || c.soft || '可派'}</td>
                        {can && x.status === 'created' && (
                          <td className="r">
                            {!c.block && (
                              <button
                                className="btn sm"
                                onClick={() => act(path('assign'), { provider_id: c.id }, `已指派给 ${c.name}`)}
                              >
                                指派
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}
          {x.complaints.length > 0 && (
            <Section title="投诉">
              {x.complaints.map((c) => (
                <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    #{c.id} {c.content}
                  </span>
                  <button className="link small" onClick={() => navigate(`/service/complaints?id=${c.id}`)}>
                    {o.complaint_status[c.status]} · 去处理
                  </button>
                </div>
              ))}
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
    </Sheet>
  );
}

/** 没有服务商 App 和居民端联动，服务商、居民的操作在这里模拟 */
function Simulate({
  x,
  act,
  path,
}: {
  x: Detail;
  act: (p: string, j?: object, ok?: string) => Promise<unknown>;
  path: (a: string) => string;
}) {
  const s = x.status;
  const grabbable = s === 'created' && x.mode === 'grab' && !x.need_manual;
  if (!grabbable && !['dispatched', 'accepted', 'serving', 'finished', 'checked'].includes(s)) return null;
  return (
    <>
      <span className="muted small">模拟：</span>
      {grabbable && (
        <button className="btn" onClick={() => act(path('grab'), {}, '已被抢单')}>
          服务商抢单
        </button>
      )}
      {s === 'dispatched' && (
        <>
          <button className="btn" onClick={() => act(path('accept'), {}, '服务商已接单')}>
            服务商接单
          </button>
          <ReasonButton
            label="服务商拒单"
            title="模拟服务商拒单"
            text="拒单记在这家头上，系统马上派给下一家。"
            onOk={(r) => act(path('reject'), { reason: r }, '已拒单，系统重新派单')}
          />
        </>
      )}
      {s === 'accepted' && (
        <button className="btn" onClick={() => act(path('arrive'), {}, '已上门打卡')}>
          上门打卡
        </button>
      )}
      {s === 'serving' && (
        <button className="btn" onClick={() => act(path('finish'), {}, '已完工')}>
          完工
        </button>
      )}
      {s === 'finished' && (
        <>
          <button className="btn" onClick={() => act(path('check'), { passed: true }, '居民已验收')}>
            居民验收
          </button>
          <ReasonButton
            label="验收不通过"
            title="模拟居民验收不通过"
            text="退回服务中返工，完工时限重新算。"
            onOk={(r) => act(path('check'), { passed: false, reason: r }, '已退回返工')}
          />
        </>
      )}
      {s === 'checked' && (
        <FormButton
          label="居民评价"
          title="模拟居民评价"
          fields={[
            {
              key: 'stars',
              label: '评分',
              type: 'select',
              options: [
                ['5', '5 星'],
                ['4', '4 星'],
                ['3', '3 星'],
                ['2', '2 星（会自动转投诉）'],
                ['1', '1 星（会自动转投诉）'],
              ],
            },
            { key: 'reason', label: '评价内容', type: 'textarea' },
          ]}
          onOk={(v) => act(path('rate'), { stars: Number(v.stars), reason: v.reason }, '已评价，订单完成')}
        />
      )}
    </>
  );
}
