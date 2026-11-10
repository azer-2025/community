import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Field, LoadError, Loading, Modal, MultiChips, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Meter, Section, type Stage, Status, type StatusMap, Timeline } from '../kit';
import {
  FormButton,
  type OnboardOptions,
  type ProviderDetail,
  type ProviderRow,
  pct,
  ReasonButton,
  timeline,
  useAct,
} from '../live';

/** 接入流程：签约后配置 → 沙箱联调 → 上线验收 → 试运营 → 正式运行 */
const STAGES: Stage[] = [
  { value: 'fill', label: '填写配置' },
  { value: 'sandbox', label: '沙箱联调' },
  { value: 'accept', label: '上线验收' },
  { value: 'trial', label: '试运营' },
  { value: 'live', label: '正式运行' },
];
const stageOf = (r: ProviderRow) => (r.stage === 'config' ? r.access_status : r.stage);
const STATUS: StatusMap = {
  fill: ['配置中', 'soft'],
  sandbox: ['沙箱联调中', 'solid'],
  accept: ['待验收', 'warn'],
  trial: ['试运营', 'warn'],
  live: ['正式运行', 'ok'],
  paused: ['暂停接入', 'danger'],
  blocked: ['停派中', 'danger'],
};
const statusOf = (r: ProviderRow) => (r.paused ? 'paused' : r.block ? 'blocked' : stageOf(r));
const signedRow = (r: ProviderRow) => r.signed && !r.rejected;

/** 接入配置：签约后的服务商配接入方式、覆盖小区、在手上限、分成比例；沙箱联调、验收后先试运营再正式运行。 */
export default function AccessConfig() {
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<OnboardOptions>('/api/onboard/options'));
  const list = useLoad(() => api<ProviderRow[]>('/api/onboard/providers'));
  const open = Number(sp.get('id')) || null;
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data.filter(signedRow);
  const rated = rows.filter((r) => r.rate != null);
  return (
    <>
      <ListPage
        live
        title="接入配置"
        sub="签约后的服务商在这里配接入方式、覆盖小区、在手单上限和分成；沙箱跑通联调用例、验收后进入试运营，转正后正式运行"
        stages={STAGES}
        stageOf={stageOf}
        flowTitle="接入流程"
        stats={[
          { label: '正式运行', value: rows.filter((r) => r.stage === 'live').length, unit: '家' },
          {
            label: '试运营',
            value: rows.filter((r) => r.stage === 'trial').length,
            unit: '家',
            foot: '只在 1 个小区接单',
          },
          {
            label: '服务商平均分得',
            value: rated.length ? pct(rated.reduce((s, r) => s + (r.rate ?? 0), 0) / rated.length) : '—',
            foot: `${o.period} 生效的签约比例，分润按这个算`,
          },
          {
            label: '暂停 / 停派',
            value: rows.filter((r) => r.paused || r.block).length,
            unit: '家',
            foot: '手动暂停或证照问题，不派新单',
          },
        ]}
        before={
          <Card title="配置规则" hint="后端按这些规则执行">
            <KV
              items={{
                联调用例: Object.entries(o.access_cases)
                  .map(([k, n]) => `${o.access_modes[k]} ${n} 个`)
                  .join('，'),
                覆盖小区: '改了立即生效；试运营期只在验收时选的 1 个小区接单',
                在手单上限: `同时最多接几单；每停岗 1 人减 ${o.staff_capacity}`,
                分成比例: `签约当月起生效；之后改的从下个账期（${o.next_period}）起生效，已出的分润单不受影响`,
                暂停接入: '整改等原因手动暂停，不派新单，在手的单照常做完',
              }}
            />
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...Object.entries(o.access_modes).map(([k, v]) => ({
            value: k,
            label: v,
            filter: (r: ProviderRow) => r.access_mode === k,
          })),
        ]}
        search={(r) => `${r.name} ${r.short} ${r.category}`}
        searchHint="搜服务商、品类"
        rows={rows}
        onRow={(r) => setSp({ id: String(r.id) }, { replace: true })}
        columns={[
          {
            title: '服务商',
            render: (r) => (
              <>
                <span className="cell-title">{r.short}</span>
                <span className="cell-sub">{r.category}</span>
              </>
            ),
            nowrap: true,
          },
          { title: '接入方式', render: (r) => o.access_modes[r.access_mode], nowrap: true },
          {
            title: '接单小区',
            render: (r) => (
              <span className="sub">
                {r.stage === 'trial' ? `${r.trial_community}（试运营）` : r.community_names.join('、')}
              </span>
            ),
          },
          {
            title: '服务商分得',
            render: (r) => (
              <>
                {pct(r.rate)}
                {r.rate_next != null && (
                  <span className="cell-sub">
                    {r.next_period} 起 {pct(r.rate_next)}
                  </span>
                )}
              </>
            ),
            align: 'r',
            nowrap: true,
          },
          {
            title: '在手 / 上限',
            render: (r) => (
              <span className={r.capacity_now < r.capacity ? 'warn-text' : ''}>
                {r.load}/{r.capacity_now}
              </span>
            ),
            align: 'r',
          },
          {
            title: '联调用例',
            render: (r) => (
              <Meter value={r.cases_passed} max={r.cases_total} text={`${r.cases_passed}/${r.cases_total}`} />
            ),
          },
          { title: '状态', render: (r) => <Status map={STATUS} value={statusOf(r)} /> },
        ]}
      />
      {open && <AccessSheet id={open} o={o} onClose={() => setSp({}, { replace: true })} changed={list.reload} />}
    </>
  );
}

function AccessSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: OnboardOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<ProviderDetail>(`/api/onboard/providers/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const x = d.data;
  const path = (a: string) => `/api/onboard/providers/${id}/${a}`;
  const can = me.can_write && !!x && !x.rejected;
  const cfg = x?.stage === 'config';
  return (
    <Sheet
      title={x ? x.name : '接入配置'}
      width={640}
      onClose={onClose}
      extra={x && <Status map={STATUS} value={statusOf(x)} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/service/onboarding?id=${x.id}`)}>
              看入驻记录
            </button>
            {can && x.onboarded && (
              <button className="btn" onClick={() => setEditing(true)}>
                <Pencil size={14} /> 改配置
              </button>
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {can && cfg && x.access_status === 'fill' && (
              <button
                className="btn primary"
                onClick={() => act(path('sandbox'), {}, '已开沙箱，联调说明已发给服务商')}
              >
                提交沙箱联调
              </button>
            )}
            {can && cfg && x.access_status === 'sandbox' && (
              <button
                className="btn primary"
                onClick={() => act(path('cases'), { passed: x.cases_total }, '联调用例全部通过，进入上线验收')}
              >
                模拟：服务商跑通全部用例
              </button>
            )}
            {can && cfg && x.access_status === 'accept' && (
              <>
                <ReasonButton
                  label="退回联调"
                  title="验收退回联调"
                  text="退回后联调用例清零，服务商要重新跑。"
                  need="退回原因"
                  onOk={(r) => act(path('accept'), { ok: false, note: r }, '已退回联调')}
                />
                <FormButton
                  label="验收通过，进入试运营"
                  title="上线验收"
                  primary
                  hint={`切到生产后先在 1 个小区试运营，派单权重 ×${o.trial.weight}；满 ${o.trial.days} 天、完成 ≥${o.trial.min_orders} 单、综合分 ≥${o.trial.pass_score} 后在入驻审核里转正。`}
                  fields={[
                    {
                      key: 'community_id',
                      label: '试运营小区',
                      type: 'select',
                      options: x.communities.map((c, i) => [String(c), x.community_names[i]] as [string, string]),
                    },
                  ]}
                  onOk={(v) =>
                    act(path('accept'), { ok: true, community_id: Number(v.community_id) }, '已切生产，开始试运营')
                  }
                />
              </>
            )}
            {can &&
              x.onboarded &&
              (x.paused ? (
                <ReasonButton
                  label="恢复接入"
                  title="恢复接入"
                  text="恢复后重新参与派单（证照有问题的仍会停派）。"
                  need="整改结果"
                  primary
                  onOk={(r) => act(path('resume'), { note: r }, '已恢复接入')}
                />
              ) : (
                <ReasonButton
                  label="暂停接入"
                  title={`暂停「${x.short}」接入`}
                  text="暂停后不再派新单，在手的单照常做完。"
                  need="暂停原因"
                  danger
                  onOk={(r) => act(path('pause'), { note: r }, '已暂停，不再派新单')}
                />
              ))}
          </>
        )
      }
    >
      {!x ? (
        <Loading />
      ) : (
        <>
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(x)} failed={x.paused || !!x.block} />
            {x.paused && <div className="notice-bar danger mt">已暂停接入：{x.pause_reason}</div>}
            {!x.paused && x.block && <div className="notice-bar danger mt">停派中：{x.block}</div>}
            {x.off_duty.length > 0 && (
              <div className="notice-bar mt">
                {x.off_duty.join('、')} 证照过期 / 不通过已停岗，在手单上限 {x.capacity} → {x.capacity_now}。
              </div>
            )}
          </Section>
          <Section title="接入参数">
            <KV
              items={{
                服务品类: `${x.category}（${x.services.join('、')}）`,
                接入方式: o.access_modes[x.access_mode],
                环境: x.access_status === 'prod' ? '生产' : '沙箱',
                联调用例: `${x.cases_passed}/${x.cases_total} 通过`,
                签约覆盖小区: x.community_names.join('、'),
                现在接单的小区: x.onboarded
                  ? x.stage === 'trial'
                    ? `${x.trial_community}（试运营）`
                    : x.community_names.join('、')
                  : '还没上线',
                在手单上限: x.off_duty.length ? `${x.capacity_now}（签约 ${x.capacity}）` : `${x.capacity}`,
                派单权重: `×${x.weight}（${x.grade} 级${x.stage === 'trial' ? `，试运营 ×${o.trial.weight}` : ''}）`,
              }}
            />
          </Section>
          <Section title="分成比例" extra={<span className="muted small">分润管理按账期取生效的那一条</span>}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>生效账期</th>
                    <th className="r">服务商分得</th>
                    <th className="r">平台留存</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {x.rates.map((r) => (
                    <tr key={r.from_period}>
                      <td>{r.from_period} 起</td>
                      <td className="r">{pct(r.rate)}</td>
                      <td className="r">{pct(1 - r.rate)}</td>
                      <td className="sub">
                        {r.note} · {r.actor}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small mt">平台留存里含小区物业的 5%。</p>
          </Section>
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {x && editing && (
        <EditModal x={x} o={o} onClose={() => setEditing(false)} onSave={(f) => act(path('config'), f, '已保存')} />
      )}
    </Sheet>
  );
}

function EditModal({
  x,
  o,
  onClose,
  onSave,
}: {
  x: ProviderDetail;
  o: OnboardOptions;
  onClose: () => void;
  onSave: (f: { communities: number[]; capacity: number; rate: number }) => Promise<unknown>;
}) {
  const [communities, setCommunities] = useState(x.communities);
  const [capacity, setCapacity] = useState(x.capacity);
  const [rate, setRate] = useState(Math.round((x.rate_next ?? x.rate ?? o.share_rate_default) * 100));
  const [lo, hi] = o.share_rate_range;
  return (
    <Modal
      title={`改接入配置 · ${x.short}`}
      width={600}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!communities.length}
            onClick={async () => {
              if ((await onSave({ communities, capacity, rate: rate / 100 })) !== undefined) close();
            }}
          >
            保存
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field
          label="签约覆盖小区"
          full
          help={x.stage === 'trial' ? '试运营小区不能去掉；转正后才在其余小区接单' : '立即生效'}
        >
          <MultiChips
            options={o.communities.map((c) => ({
              value: c.id,
              label: c.name,
              disabled: x.stage === 'trial' && c.id === x.trial_community_id,
            }))}
            value={communities}
            onChange={setCommunities}
          />
        </Field>
        <Field label="在手单上限" htmlFor="ac-cap" help="立即生效">
          <input
            id="ac-cap"
            type="number"
            className="input"
            min={o.capacity_range[0]}
            max={o.capacity_range[1]}
            value={capacity}
            onChange={(e) => setCapacity(Number(e.target.value))}
          />
        </Field>
        <Field
          label="服务商分得（%）"
          htmlFor="ac-rate"
          help={`${o.next_period} 起生效，范围 ${lo * 100}～${hi * 100}`}
        >
          <input
            id="ac-rate"
            type="number"
            className="input"
            min={lo * 100}
            max={hi * 100}
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
          />
        </Field>
      </div>
    </Modal>
  );
}
