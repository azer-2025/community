import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Field, LoadError, Loading, Modal, press, Seg, Sheet, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, Status, Tag, Timeline } from '../kit';
import { ReasonButton, stagesOf, statusMap, timeline, useAct } from '../live';
import type { DeviceDetail, DeviceOptions, DeviceRow } from './shared';

const TONES = {
  stock: 'soft',
  out: 'solid',
  install: 'solid',
  active: 'solid',
  use: 'ok',
  fault: 'danger',
  scrap: 'dim',
} as const;
// 故障停在「在用」环节（在修）；报废不在主流程上
const stageOf = (x: DeviceRow) => (x.status === 'fault' ? 'use' : x.status);
const day = (iso: string | null) => (iso ? dt(iso, true).slice(0, 10) : '—');

/** 设备台账：每台设备从入库到在用的全过程，谁的、投在哪个项目、装在哪、保修到什么时候。 */
export default function Ledger() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<DeviceOptions>('/api/devices/options'));
  const list = useLoad(() => api<DeviceRow[]>('/api/devices/ledger'));
  const [creating, setCreating] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.device_status, TONES);
  const live = rows.filter((x) => ['use', 'fault'].includes(x.status));
  return (
    <>
      <ListPage
        live
        title="设备台账"
        sub={`每台设备一条档案：入库 → 出库（投到联调通过的资产方项目）→ 安装 → 激活 → 在用；入户设备要居民扫码绑定才激活，激活后设备首次上报心跳（约 ${o.heartbeat_min} 分钟）转在用；离线 / 故障转运维监控，修不好走报废`}
        actions={
          me.can_write && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> 新增入库
            </button>
          )
        }
        stages={stagesOf(o.device_status, o.device_stages)}
        stageOf={stageOf}
        flowTitle="设备生命周期"
        stats={[
          {
            label: '在网设备',
            value: live.length.toLocaleString('zh-CN'),
            unit: '台',
            foot: `台账共 ${rows.length} 台：在库 ${rows.filter((x) => x.status === 'stock').length}、报废 ${rows.filter((x) => x.status === 'scrap').length}`,
          },
          { label: '在用', value: rows.filter((x) => x.status === 'use').length.toLocaleString('zh-CN'), unit: '台' },
          {
            label: '故障',
            value: rows.filter((x) => x.status === 'fault').length,
            unit: '台',
            foot: '离线 / 故障没恢复，已转运维监控',
          },
          {
            label: '两年内过保',
            value: rows.filter((x) => x.warranty_soon).length,
            unit: '台',
            foot: '提前和资产方谈续保',
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          ...Object.entries(o.types).map(([k, t]) => ({
            value: k,
            label: t.name,
            filter: (x: DeviceRow) => x.type === k,
          })),
        ]}
        search={(x) => `${x.sn} ${x.community ?? ''} ${x.place} ${x.owner_name} ${x.project_no ?? ''}`}
        searchHint="搜 SN、小区、位置、项目"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '设备',
            render: (x) => (
              <>
                <span className="cell-title">{x.type_name}</span>
                <span className="cell-sub mono">{x.sn}</span>
              </>
            ),
          },
          { title: '型号', render: (x) => <span className="mono">{x.model}</span>, nowrap: true },
          {
            title: '资产方',
            render: (x) => (
              <>
                <span className="sub">{x.owner_name}</span>
                {x.project_no && <span className="cell-sub mono">{x.project_no}</span>}
              </>
            ),
          },
          {
            title: '安装位置',
            render: (x) =>
              x.community ? (
                <>
                  {x.community}
                  <span className="cell-sub">
                    {x.place || '待安装'}
                    {x.household ? ' · 入户' : ''}
                  </span>
                </>
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '保修到', render: (x) => x.warranty_to, nowrap: true },
          {
            title: '状态',
            render: (x) => (
              <>
                <Status map={S} value={x.status} />
                {x.alarm && x.status !== 'fault' && <span className="cell-sub">{o.alarm_kinds[x.alarm.kind]}告警</span>}
              </>
            ),
            nowrap: true,
          },
        ]}
      />
      {open && <DeviceSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
      {creating && (
        <NewStock
          o={o}
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            list.reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

function DeviceSheet({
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
  const d = useLoad(() => api<DeviceDetail>(`/api/devices/ledger/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [step, setStep] = useState<'ship' | 'install' | null>(null);
  const x = d.data;
  const path = (a: string) => `/api/devices/ledger/${id}/${a}`;
  const S = statusMap(o.device_status, TONES);
  return (
    <Sheet
      title={x ? `${x.type_name} · ${x.sn}` : '设备'}
      width={620}
      onClose={onClose}
      extra={x && <Status map={S} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            {me.can_write && !['scrap', 'stock'].includes(x.status) && (
              <ReasonButton
                label="报废"
                title="报废设备"
                text={`${x.type_name} ${x.sn} 报废后不再计服务费；没关的告警一起关闭，在用的绑定自动解除。`}
                need="报废原因"
                danger
                onOk={(r) => act(path('scrap'), { note: r }, '已报废')}
              />
            )}
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {x.alarm && (
              <button className="btn" onClick={() => navigate(`/device/monitor?id=${x.alarm?.id}`)}>
                去运维监控
              </button>
            )}
            {x.binding && (
              <button className="btn" onClick={() => navigate(`/device/activation?id=${x.binding?.id}`)}>
                看绑定申请
              </button>
            )}
            {me.can_write && x.status === 'stock' && (
              <button className="btn primary" onClick={() => setStep('ship')}>
                出库
              </button>
            )}
            {me.can_write && x.status === 'out' && (
              <button className="btn primary" onClick={() => setStep('install')}>
                登记安装完成
              </button>
            )}
            {me.can_write && x.status === 'install' && !x.household && (
              <button className="btn primary" onClick={() => act(path('activate'), {}, '已激活，等设备首次上报心跳')}>
                激活
              </button>
            )}
            {x.status === 'install' && x.household && !x.binding && (
              <button className="btn primary" onClick={() => navigate('/device/activation')}>
                去激活绑定
              </button>
            )}
            {me.can_write && x.status === 'use' && (
              <ReasonButton
                label="报修"
                title="报修"
                text="开一条故障告警转运维监控派单；修好之前设备算故障，不计服务费。"
                need="哪里坏了"
                onOk={(r) => act(path('fault'), { note: r }, '已报修，转运维监控')}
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
              stages={stagesOf(o.device_status, o.device_stages)}
              current={x.status === 'scrap' ? 'use' : stageOf(x)}
              failed={['fault', 'scrap'].includes(x.status)}
            />
            {x.status === 'scrap' && <div className="notice-bar mt">已报废，不再参与资产方对账和分成。</div>}
            {x.status === 'active' && (
              <div className="notice-bar mt">已激活，等设备首次上报心跳（约 {o.heartbeat_min} 分钟）自动转在用。</div>
            )}
            {x.status === 'install' && x.household && (
              <div className="notice-bar mt">
                入户设备：居民扫码申请绑定，系统核对实名、房屋和安装位置一致后才激活
                {x.binding ? `（申请 ${x.binding.no} 处理中）` : '，还没人扫码'}。
              </div>
            )}
            {x.false_hint && <div className="notice-bar danger mt">{x.false_hint}</div>}
          </Section>
          <Section title="档案">
            <KV
              items={{
                SN: <span className="mono">{x.sn}</span>,
                类型: `${x.type_name}（${x.model}）`,
                资产方: x.owner_name,
                投放项目: x.project_no ? `${x.project_no} ${x.project_name}` : '未投放',
                小区: x.community ?? '—',
                位置: x.place ? `${x.place}（${x.household ? '入户' : '公共区域'}）` : '—',
                安装: x.installer ? `${x.installer} · ${day(x.installed_at)}` : '—',
                入库日期: day(x.stock_at),
                投入使用: day(x.used_at),
                保修到: (
                  <>
                    {x.warranty_to} {x.in_warranty ? <Tag tone="ok">在保</Tag> : <Tag tone="warn">已过保</Tag>}
                  </>
                ),
                服务费: `¥${o.types[x.type].fee} / 台·月，按${o.fee_basis}`,
              }}
            />
          </Section>
          {x.binding && (
            <Section title="绑定">
              <KV
                items={{
                  申请单: <span className="mono">{x.binding.no}</span>,
                  居民: x.binding.resident,
                  房屋: x.binding.house,
                  状态: o.binding_status[x.binding.status],
                }}
              />
            </Section>
          )}
          {x.alarms.length > 0 && (
            <Section title="告警" extra={<span className="muted small">最近 {x.alarms.length} 条</span>}>
              <table className="table">
                <tbody>
                  {x.alarms.map((a) => (
                    <tr key={a.id} className="clickable" {...press(() => navigate(`/device/monitor?id=${a.id}`))}>
                      <td className="mono">{a.no}</td>
                      <td>{o.alarm_kinds[a.kind]}</td>
                      <td className="sub">{dt(a.at)}</td>
                      <td>{a.close_kind ? o.alarm_close_kinds[a.close_kind] : o.alarm_status[a.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}
          <Section title="生命周期记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {step === 'ship' && x && (
        <ShipModal x={x} onClose={() => setStep(null)} onOk={(b) => act(path('ship'), b, '已出库')} />
      )}
      {step === 'install' && x && (
        <InstallModal x={x} o={o} onClose={() => setStep(null)} onOk={(b) => act(path('install'), b, '已登记安装')} />
      )}
    </Sheet>
  );
}

function ShipModal({
  x,
  onClose,
  onOk,
}: {
  x: DeviceDetail;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const [pid, setPid] = useState(x.projects[0]?.id ?? 0);
  const p = x.projects.find((y) => y.id === pid);
  const [cid, setCid] = useState(p?.communities[0]?.id ?? 0);
  return (
    <Modal
      title="出库"
      width={500}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!pid}
            onClick={async () => {
              if ((await onOk({ project_id: pid, community_id: cid })) !== undefined) close();
            }}
          >
            出库
          </button>
        </>
      )}
    >
      {x.projects.length ? (
        <div className="form-grid">
          <Field label="投到哪个项目" required full htmlFor="sh-p" help="只列出这家资产方投放中、投这类设备的项目">
            <select
              id="sh-p"
              className="select"
              value={pid}
              onChange={(e) => {
                const v = Number(e.target.value);
                setPid(v);
                setCid(x.projects.find((y) => y.id === v)?.communities[0]?.id ?? 0);
              }}
            >
              {x.projects.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.no} {y.name}（还能投 {y.left} 台）
                </option>
              ))}
            </select>
          </Field>
          <Field label="小区" required full htmlFor="sh-c">
            <select id="sh-c" className="select" value={cid} onChange={(e) => setCid(Number(e.target.value))}>
              {p?.communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : (
        <p className="sub">
          {x.owner_name}没有投放中、投{x.type_name}的项目。先在「资产方对接」签约并联调通过。
        </p>
      )}
    </Modal>
  );
}

interface House {
  house: string;
  name: string;
  age: number | null;
  hub: boolean;
}

function InstallModal({
  x,
  o,
  onClose,
  onOk,
}: {
  x: DeviceDetail;
  o: DeviceOptions;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const mount = o.types[x.type].mount;
  const [household, setHousehold] = useState<'yes' | 'no'>(mount === 'household' ? 'yes' : 'no');
  const [place, setPlace] = useState('');
  const [installer, setInstaller] = useState('');
  const [q, setQ] = useState('');
  const inHome = household === 'yes';
  const found = useLoad(
    () =>
      inHome && q.trim()
        ? api<House[]>(`/api/devices/houses?community_id=${x.community_id}&q=${encodeURIComponent(q.trim())}`)
        : Promise.resolve([] as House[]),
    [q, inHome],
  );
  return (
    <Modal
      title="登记安装完成"
      width={520}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!place.trim() || !installer.trim()}
            onClick={async () => {
              if ((await onOk({ place, household: inHome, installer })) !== undefined) close();
            }}
          >
            确定
          </button>
        </>
      )}
    >
      <div className="form-grid">
        {mount === 'either' && (
          <Field label="装在哪" full>
            <Seg
              value={household}
              onChange={setHousehold}
              items={[
                { value: 'no', label: '公共区域（楼道、配电间…）' },
                { value: 'yes', label: '住户家里' },
              ]}
            />
          </Field>
        )}
        {inHome && (
          <Field
            label="找这户（已绑房的居民）"
            full
            htmlFor="in-q"
            help="入户设备的位置要和居民绑定的房屋一致，绑定时会核对"
          >
            <input
              id="in-q"
              className="input"
              placeholder={`${x.community} 的房屋或居民称呼`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </Field>
        )}
        {inHome && (found.data?.length ?? 0) > 0 && (
          <div className="full chips">
            {found.data?.map((h) => (
              <button
                type="button"
                key={`${h.house}-${h.name}`}
                className={`chip${place === h.house ? ' on' : ''}`}
                onClick={() => setPlace(h.house)}
              >
                {h.house} · {h.name}
                {h.age != null ? ` ${h.age} 岁` : ''}
                {h.hub ? '（居民端）' : ''}
              </button>
            ))}
          </div>
        )}
        <Field label={inHome ? '房屋' : '位置'} required full htmlFor="in-p">
          <input
            id="in-p"
            className="input"
            placeholder={inHome ? '如 3 栋 2 单元 501' : '如 1 号大门、3 栋 1 单元楼道'}
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
        </Field>
        <Field label="安装人" required full htmlFor="in-i">
          <input id="in-i" className="input" value={installer} onChange={(e) => setInstaller(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function NewStock({ o, onClose, onDone }: { o: DeviceOptions; onClose: () => void; onDone: (id: number) => void }) {
  const types = Object.entries(o.types);
  const owners = Object.entries(o.owners);
  const [t, setT] = useState(types[0][0]);
  const [owner, setOwner] = useState(owners[0][0]);
  const [count, setCount] = useState('1');
  const [sn, setSn] = useState('');
  const { act } = useAct(() => {});
  const ty = o.types[t];
  return (
    <Modal
      title="新增入库"
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              const r = await act<{ ids: number[]; sns: string }>(
                '/api/devices/ledger',
                { type: t, owner, count: Number(count), sn },
                '已入库',
              );
              if (r) onDone(r.ids[0]);
            }}
          >
            入库
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="设备类型" required htmlFor="ns-t">
          <select id="ns-t" className="select" value={t} onChange={(e) => setT(e.target.value)}>
            {types.map(([k, x]) => (
              <option key={k} value={k}>
                {x.name} · {x.model}
              </option>
            ))}
          </select>
        </Field>
        <Field label="资产方" required htmlFor="ns-o">
          <select id="ns-o" className="select" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {owners.map(([k, x]) => (
              <option key={k} value={k}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="台数" required htmlFor="ns-n" help={`一次最多 ${o.batch_max} 台；质保 ${ty.years} 年`}>
          <input
            id="ns-n"
            className="input"
            type="number"
            min={1}
            max={o.batch_max}
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </Field>
        <Field label="SN" htmlFor="ns-sn" help={`不填按「${ty.prefix}-序号」续号；填了一次只入一台`}>
          <input id="ns-sn" className="input mono" value={sn} onChange={(e) => setSn(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
