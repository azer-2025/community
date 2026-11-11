import { Radio } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { HBars, LineChart } from '../../../components/charts';
import { Card, Field, LoadError, Loading, Modal, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline, type Tone } from '../kit';
import { type Ev, FormButton, left, pct, ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { AlarmRow, DeviceOptions } from './shared';

interface Stats {
  online: { total: number; down: number; rate: number | null };
  daily: { day: string; total: number; off: number; rate: number | null }[];
  today: number;
  open: number;
  open_urgent: number;
  escalated: number;
  avg_recover_h: number | null;
  recovered: number;
  kinds: Record<string, number>;
  false: number;
}
interface Detail extends AlarmRow {
  events: Ev[];
  fixers: { id: number; name: string; category: string; block: string }[];
  warranty_to: string;
  in_warranty: boolean;
  owner_name: string;
  device_status: string;
  false_hint: string;
}

const TONES = { alarm: 'danger', ack: 'warn', dispatch: 'solid', fix: 'solid', recover: 'ok', close: 'dim' } as const;
const KIND_TONE: Record<string, Tone> = { offline: 'danger', battery: 'warn', fault: 'danger', trigger: 'warn' };
const OPEN = ['alarm', 'ack', 'dispatch', 'fix', 'recover'];

/** 时限列：没确认的看确认时限，派了单的看到场时限，其余看恢复时限 */
function Due({ x }: { x: AlarmRow }) {
  if (!['alarm', 'ack', 'dispatch', 'fix'].includes(x.status)) return <span className="muted">—</span>;
  const pick =
    x.status === 'alarm'
      ? { label: '确认', at: x.ack_due }
      : x.status === 'dispatch'
        ? { label: '到场', at: x.arrive_due }
        : { label: '恢复', at: x.recover_due };
  const l = left(pick.at);
  if (!l) return <span className="muted">—</span>;
  return (
    <span className={l.over ? 'danger-text' : 'sub'}>
      {pick.label} {l.text}
    </span>
  );
}

/** 运维监控：设备在线率和告警；确认 → 派运维单给维修服务商 / 资产方质保 → 到场 → 恢复 → 关闭，各环节超时自动升级给主管。 */
export default function Monitor() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<DeviceOptions>('/api/devices/options'));
  const stats = useLoad(() => api<Stats>('/api/devices/monitor'));
  const list = useLoad(() => api<AlarmRow[]>('/api/devices/alarms'));
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  const reload = () => {
    list.reload();
    stats.reload();
  };
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.alarm_status, TONES);
  const x = stats.data;
  const lim = o.alarm_limit;
  return (
    <>
      <ListPage
        live
        title="运维监控"
        sub={`设备上报离线、低电量、故障、探测报警，台账报修、客服投诉转来的也在这里；紧急 ${lim.urgent.ack} 分钟内确认、派单后 ${lim.urgent.arrive / 60} 小时到场，一般 ${lim.normal.ack / 60} 小时确认、${lim.normal.arrive / 60} 小时到场，超时自动升级给主管；恢复 ${o.alarm_auto_close_h} 小时没再报系统自动关闭`}
        actions={
          me.can_write && (
            <SimButton
              o={o}
              onDone={(id) => {
                reload();
                setOpen(id);
              }}
            />
          )
        }
        stages={stagesOf(o.alarm_status, o.alarm_stages)}
        stageOf={(r) => r.status}
        flowTitle="告警处理流程"
        stats={[
          {
            label: '设备在线率',
            value: x?.online.rate != null ? pct(x.online.rate) : '—',
            foot: x ? `在线 ${x.online.total - x.online.down} / 在网 ${x.online.total} 台` : '',
          },
          { label: '今日告警', value: x?.today ?? '—', unit: '条' },
          {
            label: '未关闭',
            value: x?.open ?? '—',
            unit: '条',
            foot: x ? `紧急 ${x.open_urgent} 条 · 已升级主管 ${x.escalated} 条` : '',
          },
          {
            label: '平均恢复时长',
            value: x?.avg_recover_h ?? '—',
            unit: '小时',
            foot: x ? `近 7 天恢复 ${x.recovered} 条，从告警到恢复` : '',
          },
        ]}
        before={x && <Charts x={x} o={o} />}
        tabs={[
          { value: 'open', label: '未关闭', filter: (r: AlarmRow) => OPEN.includes(r.status) },
          { value: 'urgent', label: '紧急', filter: (r: AlarmRow) => r.level === 'urgent' && OPEN.includes(r.status) },
          { value: 'esc', label: '已升级', filter: (r: AlarmRow) => r.escalated && OPEN.includes(r.status) },
          { value: 'all', label: '全部' },
        ]}
        search={(r) => `${r.no} ${r.sn} ${r.type_name} ${r.community} ${r.place} ${r.work_no}`}
        searchHint="搜告警号、SN、位置、运维单"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '设备',
            render: (r) => (
              <>
                <span className="cell-title">{r.type_name}</span>
                <span className="cell-sub mono">{r.sn}</span>
              </>
            ),
          },
          {
            title: '位置',
            render: (r) => (
              <>
                {r.community}
                <span className="cell-sub">{r.place}</span>
              </>
            ),
          },
          {
            title: '告警',
            render: (r) => (
              <>
                <Tag tone={KIND_TONE[r.kind]}>{o.alarm_kinds[r.kind]}</Tag>
                {r.source !== 'device' && <span className="cell-sub">{o.alarm_sources[r.source]}</span>}
              </>
            ),
            nowrap: true,
          },
          {
            title: '级别',
            render: (r) => (r.level === 'urgent' ? <span className="danger-text">紧急</span> : '一般'),
            nowrap: true,
          },
          {
            title: '运维单',
            render: (r) =>
              r.work_no ? (
                <>
                  <span className="mono">{r.work_no}</span>
                  <span className="cell-sub">{r.provider ?? o.handlers[r.handler]}</span>
                </>
              ) : r.handler === 'remote' ? (
                <span className="sub">远程处理</span>
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '时间', render: (r) => dt(r.at), nowrap: true },
          { title: '时限', render: (r) => <Due x={r} />, nowrap: true },
          {
            title: '状态',
            render: (r) => (
              <>
                <Status map={S} value={r.status} />
                {r.escalated && r.status !== 'close' && <span className="cell-sub danger-text">已升级</span>}
                {r.close_kind && r.close_kind !== 'done' && (
                  <span className="cell-sub">{o.alarm_close_kinds[r.close_kind]}</span>
                )}
              </>
            ),
            nowrap: true,
          },
        ]}
      />
      {open && <AlarmSheet id={open} o={o} onClose={() => setOpen(null)} changed={reload} />}
    </>
  );
}

function Charts({ x, o }: { x: Stats; o: DeviceOptions }) {
  return (
    <div className="grid g-2-1">
      <Card title="近 7 天离线 / 故障设备" hint="当天出现过离线或故障的台数（左轴）· 在线率（右轴，虚线）">
        <LineChart
          data={x.daily.map((d) => ({ label: d.day.slice(5), off: d.off, rate: d.rate ?? 0 }))}
          x="label"
          series={[
            { key: 'off', label: '离线 / 故障台数' },
            { key: 'rate', label: '在线率', right: true, dash: true },
          ]}
          fmtRight={(v) => `${(v * 100).toFixed(1)}%`}
          height={220}
        />
      </Card>
      <Card title="告警类型" hint={`近 7 天；另有误报 ${x.false} 条`}>
        <HBars
          items={Object.entries(o.alarm_kinds).map(([k, name]) => ({ name, value: x.kinds[k] ?? 0 }))}
          fmt={(v) => `${v} 条`}
        />
      </Card>
    </div>
  );
}

function AlarmSheet({
  id,
  o,
  onClose,
  changed,
}: {
  id: number;
  o: DeviceOptions;
  onClose: () => void;
  changed: () => void;
}) {
  const { me } = useSession();
  const navigate = useNavigate();
  const d = useLoad(() => api<Detail>(`/api/devices/alarms/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [dispatching, setDispatching] = useState(false);
  const x = d.data;
  const path = (a: string) => `/api/devices/alarms/${id}/${a}`;
  const canFalse = x && o.alarm_false_kinds.includes(x.kind);
  const admin = me.role === 'admin';
  return (
    <Sheet
      title={x ? `${x.type_name} · ${o.alarm_kinds[x.kind]}` : '告警'}
      width={620}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.alarm_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/device/ledger?id=${x.device_id}`)}>
              看设备台账
            </button>
            {x.ticket_id && (
              <button className="btn" onClick={() => navigate(`/user/complaints?id=${x.ticket_id}`)}>
                看客服工单
              </button>
            )}
            <div className="grow" />
            {me.can_write && <Simulate x={x} act={act} path={path} />}
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && canFalse && ['alarm', 'ack'].includes(x.status) && (
              <ReasonButton
                label="判为误报"
                title="判为误报"
                text={`误报直接关闭告警，不派单；同一设备 ${o.alarm_false_repeat[1]} 天内误报 ${o.alarm_false_repeat[0]} 次会提示检查安装位置。`}
                need="判断依据"
                onOk={(r) => act(path('false'), { note: r }, '已判为误报，告警关闭')}
              />
            )}
            {me.can_write && x.status === 'alarm' && (
              <button className="btn primary" onClick={() => act(path('ack'), {}, '已确认')}>
                确认告警
              </button>
            )}
            {me.can_write && x.status === 'ack' && (
              <>
                <ReasonButton
                  label="远程处理好了"
                  title="远程处理"
                  text="不用上门：通知住户换电池、远程重启、电话确认安全等，设备恢复后记已恢复。"
                  need="怎么处理的"
                  onOk={(r) => act(path('remote'), { note: r }, '已恢复')}
                />
                <button className="btn primary" onClick={() => setDispatching(true)}>
                  派运维单
                </button>
              </>
            )}
            {me.can_write && x.status === 'recover' && (!x.escalated || admin) && (
              <FormButton
                label="关闭告警"
                title="关闭告警"
                primary
                fields={[{ key: 'note', label: '回访 / 确认情况', type: 'textarea', init: '回访住户确认正常' }]}
                onOk={(v) => act(path('close'), { note: v.note }, '告警已关闭')}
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
            <FlowStrip stages={stagesOf(o.alarm_status, o.alarm_stages)} current={x.status} />
            {x.escalated && (
              <div className="notice-bar danger mt">
                已升级给主管：{x.escalate_reason}
                {x.status !== 'close' ? '；要主管（管理员）关闭' : ''}
              </div>
            )}
            {x.close_kind && x.close_kind !== 'done' && (
              <div className="notice-bar mt">
                {o.alarm_close_kinds[x.close_kind]}：{x.close_note}
              </div>
            )}
            {x.false_hint && <div className="notice-bar mt">{x.false_hint}</div>}
          </Section>
          <Section title="告警">
            <KV
              items={{
                告警编号: <span className="mono">{x.no}</span>,
                设备: (
                  <>
                    {x.type_name} <span className="mono">{x.sn}</span>
                  </>
                ),
                位置: `${x.community} ${x.place}`,
                类型: `${o.alarm_kinds[x.kind]} · ${o.alarm_levels[x.level]}`,
                来源: x.ticket_no ? `${o.alarm_sources[x.source]} ${x.ticket_no}` : o.alarm_sources[x.source],
                内容: x.repeats ? `${x.detail}（又报了 ${x.repeats} 次）` : x.detail,
                发生时间: dt(x.at),
                确认: x.acked_at ? dt(x.acked_at) : `时限 ${dt(x.ack_due)}`,
                恢复时限: dt(x.recover_due),
                质保: `${x.owner_name} · 到 ${x.warranty_to}${x.in_warranty ? '（在保）' : '（已过保）'}`,
              }}
            />
          </Section>
          {(x.work_no || x.recovered_at) && (
            <Section title="处理">
              <KV
                items={{
                  处理方式: o.handlers[x.handler] ?? '—',
                  运维单: x.work_no ? `${x.work_no} · ${x.provider ?? x.owner_name}` : '—',
                  派单: dt(x.dispatched_at),
                  到场: x.arrived_at ? dt(x.arrived_at) : x.arrive_due ? `时限 ${dt(x.arrive_due)}` : '—',
                  恢复: x.recovered_at ? `${dt(x.recovered_at)} · ${x.recover_note}` : '—',
                  关闭: x.closed_at ? `${dt(x.closed_at)}${x.close_note ? ` · ${x.close_note}` : ''}` : '—',
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {dispatching && x && (
        <Dispatch x={x} o={o} onClose={() => setDispatching(false)} onOk={(b) => act(path('dispatch'), b, '已派单')} />
      )}
    </Sheet>
  );
}

/** 维修方（服务商 / 资产方）和设备的动作在这里模拟 */
function Simulate({
  x,
  act,
  path,
}: {
  x: Detail;
  act: (p: string, j?: object, ok?: string) => Promise<unknown>;
  path: (a: string) => string;
}) {
  if (!['dispatch', 'fix'].includes(x.status)) return null;
  return (
    <>
      <span className="muted small">模拟：</span>
      {x.status === 'dispatch' && (
        <button className="btn" onClick={() => act(path('arrive'), {}, '师傅已到场')}>
          师傅到场
        </button>
      )}
      {x.status === 'fix' && (
        <ReasonButton
          label="修好恢复上线"
          title="模拟维修方修好"
          text="设备恢复上线，台账回到在用。"
          need="怎么修的"
          onOk={(r) => act(path('repaired'), { note: r }, '设备已恢复')}
        />
      )}
    </>
  );
}

function Dispatch({
  x,
  o,
  onClose,
  onOk,
}: {
  x: Detail;
  o: DeviceOptions;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const ok = x.fixers.filter((f) => !f.block);
  const warrantyOk = x.kind === 'fault' && x.in_warranty;
  const [handler, setHandler] = useState<'provider' | 'warranty'>(warrantyOk && !ok.length ? 'warranty' : 'provider');
  const [pid, setPid] = useState(ok[0]?.id ?? 0);
  const lim = o.alarm_limit[x.level];
  return (
    <Modal
      title="派运维单"
      onClose={onClose}
      width={500}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={handler === 'provider' ? !pid : !warrantyOk}
            onClick={async () => {
              if ((await onOk({ handler, provider_id: handler === 'provider' ? pid : null })) !== undefined) close();
            }}
          >
            派单
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <p className="sub full">
          {x.type_name} {x.sn} · {x.community} {x.place}；{o.alarm_levels[x.level]}，派单后 {lim.arrive / 60} 小时内到场
        </p>
        <Field label="派给" full>
          <Seg
            value={handler}
            onChange={setHandler}
            items={[
              { value: 'provider', label: o.handlers.provider },
              { value: 'warranty', label: o.handlers.warranty },
            ]}
          />
        </Field>
        {handler === 'provider' ? (
          <Field
            label="服务商"
            required
            full
            htmlFor="dp-p"
            help="只列出能修这类设备、在这个小区接单的服务商；证照有问题停派的不能选"
          >
            <select id="dp-p" className="select" value={pid} onChange={(e) => setPid(Number(e.target.value))}>
              {x.fixers.map((f) => (
                <option key={f.id} value={f.id} disabled={!!f.block}>
                  {f.name}（{f.category}）{f.block ? ` · ${f.block}` : ''}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className={`full small ${warrantyOk ? 'sub' : 'danger-text'}`}>
            {warrantyOk
              ? `硬件故障、质保到 ${x.warranty_to}：派给${x.owner_name}换新。`
              : x.kind !== 'fault'
                ? '资产方质保只管硬件故障。'
                : `质保到 ${x.warranty_to} 已过，派维修服务商。`}
          </p>
        )}
      </div>
    </Modal>
  );
}

function SimButton({ o, onDone }: { o: DeviceOptions; onDone: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const [sn, setSn] = useState('');
  const [kind, setKind] = useState('offline');
  const { act } = useAct(() => {});
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>
        <Radio size={16} /> 模拟设备上报
      </button>
      {open && (
        <Modal
          title="模拟设备上报告警"
          width={460}
          onClose={() => setOpen(false)}
          footer={(close) => (
            <>
              <button className="btn" onClick={close}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!sn.trim()}
                onClick={async () => {
                  const r = await act<{ id: number }>('/api/devices/alarms/simulate', { sn, kind }, '设备已上报');
                  if (r) {
                    close();
                    onDone(r.id);
                  }
                }}
              >
                上报
              </button>
            </>
          )}
        >
          <div className="form-grid">
            <p className="sub full">
              设备上报是外部动作，平时按天模拟补到昨天；这里手动报一条看处理流程。同类告警没恢复的不重复开单。
            </p>
            <Field label="设备 SN" required full htmlFor="sm-sn" help="在网（在用 / 故障）的设备，如 MJ-0001">
              <input id="sm-sn" className="input mono" value={sn} onChange={(e) => setSn(e.target.value)} />
            </Field>
            <Field label="告警类型" required full htmlFor="sm-k">
              <select id="sm-k" className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(o.alarm_kinds).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
