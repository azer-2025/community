import { QrCode } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/client';
import { Field, LoadError, Loading, Modal, Seg, Sheet, Switch, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, Tag, Timeline } from '../kit';
import { left, ReasonButton, statusMap, timeline, useAct } from '../live';
import type { BindingRow, DeviceOptions } from './shared';

interface Detail extends BindingRow {
  events: { at: string; actor: string; action: string; note: string }[];
}
interface Bindable {
  id: number;
  sn: string;
  type: string;
  type_name: string;
  community: string;
  place: string;
}

const TONES = {
  apply: 'soft',
  review: 'warn',
  active: 'ok',
  visit: 'ok',
  rejected: 'danger',
  unbound: 'dim',
} as const;
/** 系统核对不通过的停在「信息核对」，人工驳回的停在「人工审核」，解绑的算走完了回访 */
const stageOf = (x: BindingRow) =>
  x.status === 'rejected'
    ? x.reasons.length
      ? 'review'
      : 'check'
    : x.status === 'unbound'
      ? 'visit'
      : x.status === 'apply'
        ? 'apply'
        : x.status;
const who = (x: BindingRow, o: DeviceOptions) =>
  x.relation === 'self' || x.relation === 'tenant'
    ? `${o.relations[x.relation]}`
    : `${x.applicant}（${o.relations[x.relation]}）`;

/** 激活绑定：入户设备由居民扫码绑到自己家；系统核对实名和房屋，代办、租户、一户多台、老人年龄待核实的人工审核；激活后回访。 */
export default function Activation() {
  const { me } = useSession();
  const [sp, setSp] = useSearchParams();
  const opts = useLoad(() => api<DeviceOptions>('/api/devices/options'));
  const list = useLoad(() => api<BindingRow[]>('/api/devices/bindings'));
  const [sim, setSim] = useState(false);
  const open = Number(sp.get('id')) || null;
  const setOpen = (id: number | null) => setSp(id ? { id: String(id) } : {}, { replace: true });
  if (opts.error || list.error) return <LoadError error={opts.error || list.error} onRetry={list.reload} />;
  if (!opts.data || !list.data) return <Loading />;
  const o = opts.data;
  const rows = list.data;
  const S = statusMap(o.binding_status, TONES);
  const stages: Stage[] = o.binding_stages.map((k) => ({ value: k, label: o.binding_stage_names[k] }));
  const week = Date.now() - 7 * 86400000;
  return (
    <>
      <ListPage
        live
        title="激活绑定"
        sub={`入户设备（烟感、水浸、银发陪伴终端）SN 绑到居民和房屋后才激活：扫码后系统 ${o.binding_check_min} 分钟内核对实名、房屋和安装位置；代办、租户、一户超量、老人年龄待核实的人工审核；银发陪伴终端只给 ${o.elder_age} 岁以上独居 / 空巢老人；激活后 ${o.visit_days} 天内电话回访`}
        actions={
          me.can_write && (
            <button className="btn" onClick={() => setSim(true)}>
              <QrCode size={16} /> 模拟居民扫码
            </button>
          )
        }
        stages={stages}
        stageOf={stageOf}
        flowTitle="绑定流程"
        stats={[
          {
            label: '近 7 天申请',
            value: rows.filter((x) => new Date(x.created_at).getTime() > week).length,
            unit: '单',
            foot: `累计 ${rows.length} 单`,
          },
          {
            label: '待人工审核',
            value: rows.filter((x) => x.status === 'review').length,
            unit: '单',
            foot: '多为子女、网格员代老人绑定',
          },
          {
            label: '在用绑定',
            value: rows.filter((x) => ['active', 'visit'].includes(x.status)).length,
            unit: '台',
          },
          {
            label: '待回访',
            value: rows.filter((x) => x.status === 'active').length,
            unit: '户',
            foot: `激活后 ${o.visit_days} 天内；超时 ${rows.filter((x) => x.visit_late).length} 户`,
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          {
            value: 'todo',
            label: '待处理',
            filter: (x: BindingRow) => ['apply', 'review', 'active'].includes(x.status),
          },
          { value: 'need', label: '需审核', filter: (x: BindingRow) => x.reasons.length > 0 },
          { value: 'old', label: '银发终端', filter: (x: BindingRow) => x.type === 'elder' },
          {
            value: 'end',
            label: '驳回 / 解绑',
            filter: (x: BindingRow) => ['rejected', 'unbound'].includes(x.status),
          },
        ]}
        search={(x) => `${x.no} ${x.sn} ${x.resident} ${x.community} ${x.house} ${x.applicant}`}
        searchHint="搜单号、SN、居民、房屋"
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
          {
            title: '绑定到',
            render: (x) => (
              <>
                {x.resident}
                {x.type === 'elder' && x.age != null ? `（${x.age} 岁）` : ''}
                <span className="cell-sub">
                  {x.community} {x.house}
                </span>
              </>
            ),
          },
          { title: '申请人', render: (x) => who(x, o) },
          {
            title: '审核原因',
            render: (x) =>
              x.status === 'rejected' && !x.reasons.length ? (
                <span className="danger-text small">{x.check_note}</span>
              ) : x.reasons.length ? (
                <div className="row wrap">
                  {x.reasons.map((r) => (
                    <Tag key={r} tone="warn">
                      {r}
                    </Tag>
                  ))}
                </div>
              ) : (
                <span className="muted">—</span>
              ),
          },
          { title: '申请时间', render: (x) => dt(x.created_at), nowrap: true },
          {
            title: '状态',
            render: (x) => (
              <>
                <Status map={S} value={x.status} />
                {x.visit_late && <span className="cell-sub danger-text">回访超时</span>}
              </>
            ),
            nowrap: true,
          },
        ]}
      />
      {open && <BindingSheet id={open} o={o} onClose={() => setOpen(null)} changed={list.reload} />}
      {sim && (
        <SimApply
          o={o}
          onClose={() => setSim(false)}
          onDone={(id) => {
            setSim(false);
            list.reload();
            setOpen(id);
          }}
        />
      )}
    </>
  );
}

function BindingSheet({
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
  const d = useLoad(() => api<Detail>(`/api/devices/bindings/${id}`), [id]);
  const { act } = useAct(() => {
    d.reload();
    changed();
  });
  const [visiting, setVisiting] = useState(false);
  const [unbinding, setUnbinding] = useState(false);
  const x = d.data;
  const path = (a: string) => `/api/devices/bindings/${id}/${a}`;
  const stages: Stage[] = o.binding_stages.map((k) => ({ value: k, label: o.binding_stage_names[k] }));
  const due = x?.visit_due ? left(x.visit_due) : null;
  return (
    <Sheet
      title={x ? `${x.type_name} · ${x.resident}` : '绑定申请'}
      width={620}
      onClose={onClose}
      extra={x && <Status map={statusMap(o.binding_status, TONES)} value={x.status} />}
      footer={(close) =>
        x && (
          <>
            <button className="btn" onClick={() => navigate(`/device/ledger?id=${x.device_id}`)}>
              看设备台账
            </button>
            <div className="grow" />
            <button className="btn" onClick={close}>
              关闭
            </button>
            {me.can_write && x.status === 'review' && (
              <>
                <ReasonButton
                  label="驳回"
                  title="驳回绑定"
                  text="驳回后申请人会收到短信，按原因补材料后可重新扫码申请。"
                  need="驳回原因"
                  danger
                  onOk={(r) => act(path('reject'), { note: r }, '已驳回')}
                />
                <ReasonButton
                  label="审核通过"
                  title="审核通过并激活"
                  text={`要先核实：${x.reasons.join('；')}。通过后设备激活，${o.visit_days} 天内回访。`}
                  need="怎么核实的"
                  primary
                  onOk={(r) => act(path('approve'), { note: r }, '审核通过，设备已激活')}
                />
              </>
            )}
            {me.can_write && ['active', 'visit'].includes(x.status) && (
              <button className="btn" onClick={() => setUnbinding(true)}>
                解绑
              </button>
            )}
            {me.can_write && x.status === 'active' && (
              <button className="btn primary" onClick={() => setVisiting(true)}>
                记录回访
              </button>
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
            <FlowStrip stages={stages} current={stageOf(x)} failed={['rejected', 'unbound'].includes(x.status)} />
            {x.status === 'apply' && (
              <div className="notice-bar mt">系统会在 {dt(x.check_due)} 前自动核对实名、房屋和安装位置。</div>
            )}
            {x.status === 'rejected' && (
              <div className="notice-bar danger mt">
                {x.reviewer ? `${x.reviewer} 驳回：${x.review_note}` : `系统核对不通过：${x.check_note}`}
              </div>
            )}
            {x.status === 'active' && due && (
              <div className={`notice-bar mt${due.over ? ' danger' : ''}`}>
                回访时限 {dt(x.visit_due)}（{due.text}）
                {x.visit_tries ? `；已打 ${x.visit_tries} 次没接通，${o.visit_tries} 次没接通结束回访` : ''}
              </div>
            )}
            {x.status === 'unbound' && <div className="notice-bar mt">已解绑：{x.end_reason}</div>}
          </Section>
          <Section title="绑定信息">
            <KV
              items={{
                申请单号: <span className="mono">{x.no}</span>,
                设备: `${x.type_name} · ${x.sn}`,
                安装位置: `${x.community} ${x.place}`,
                居民: `${x.resident}${x.age != null ? `（${x.age} 岁）` : ''} · ${x.phone}${x.from_hub ? ' · 居民端' : ''}`,
                绑定房屋: x.house,
                申请人: who(x, o),
                ...(x.type === 'elder' ? { 居住情况: o.living[x.living] ?? '—', 紧急联系人: x.contact || '—' } : {}),
                申请时间: dt(x.created_at),
              }}
            />
          </Section>
          {(x.checked_at || x.review_note || x.visit_note) && (
            <Section title="核对与审核">
              <KV
                items={{
                  系统核对: x.checked_at ? `${dt(x.checked_at)} · ${x.check_note}` : '—',
                  人工审核原因: x.reasons.length ? x.reasons.join('；') : '无，核对通过直接激活',
                  审核: x.reviewer ? `${x.reviewer}：${x.review_note}` : '—',
                  激活: dt(x.activated_at),
                  回访: x.visited_at ? `${dt(x.visited_at)} · ${x.visit_note}` : '—',
                }}
              />
            </Section>
          )}
          <Section title="处理记录">
            <Timeline items={timeline(x.events, dt)} />
          </Section>
        </>
      )}
      {visiting && x && (
        <VisitModal
          tries={x.visit_tries}
          max={o.visit_tries}
          onClose={() => setVisiting(false)}
          onOk={(b) => act(path('visit'), b, '回访已记录')}
        />
      )}
      {unbinding && x && (
        <UnbindModal onClose={() => setUnbinding(false)} onOk={(b) => act(path('unbind'), b, '已解绑')} />
      )}
    </Sheet>
  );
}

function VisitModal({
  tries,
  max,
  onClose,
  onOk,
}: {
  tries: number;
  max: number;
  onClose: () => void;
  onOk: (b: object) => Promise<unknown> | undefined;
}) {
  const [reached, setReached] = useState<'yes' | 'no'>('yes');
  const [note, setNote] = useState('');
  return (
    <Modal
      title="记录回访"
      width={460}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={reached === 'yes' && !note.trim()}
            onClick={async () => {
              if ((await onOk({ reached: reached === 'yes', note })) !== undefined) close();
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
          <Field label="居民怎么说" required full htmlFor="vs-n">
            <textarea id="vs-n" className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        ) : (
          <p className="muted small full">
            第 {tries + 1} 次没接通；{max} 次没接通结束回访。
          </p>
        )}
      </div>
    </Modal>
  );
}

function UnbindModal({ onClose, onOk }: { onClose: () => void; onOk: (b: object) => Promise<unknown> | undefined }) {
  const [note, setNote] = useState('');
  const [recycle, setRecycle] = useState(false);
  return (
    <Modal
      title="解绑设备"
      width={460}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn danger"
            disabled={!note.trim()}
            onClick={async () => {
              if ((await onOk({ note, recycle })) !== undefined) close();
            }}
          >
            解绑
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <p className="sub full">解绑后设备停止为这户服务、不再计服务费；有没关闭的告警要先处理完。</p>
        <Field label="解绑原因" required full htmlFor="ub-n">
          <textarea id="ub-n" className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="回收入库" full help="不回收：设备留在原位，等这户重新扫码绑定">
          <Switch on={recycle} onChange={setRecycle} label="回收入库" />
        </Field>
      </div>
    </Modal>
  );
}

function SimApply({ o, onClose, onDone }: { o: DeviceOptions; onClose: () => void; onDone: (id: number) => void }) {
  const can = useLoad(() => api<Bindable[]>('/api/devices/bindable'));
  const [did, setDid] = useState(0);
  const [relation, setRelation] = useState('self');
  const [living, setLiving] = useState('alone');
  const [contact, setContact] = useState('');
  const { act } = useAct(() => {});
  const devs = can.data ?? [];
  const d = devs.find((x) => x.id === did) ?? devs[0];
  const elder = d?.type === 'elder';
  return (
    <Modal
      title="模拟居民扫码申请绑定"
      width={520}
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!d}
            onClick={async () => {
              const r = await act<{ id: number }>(
                '/api/devices/bindings/simulate',
                { device_id: d?.id, relation, living: elder ? living : '', contact: elder ? contact : '' },
                `已提交，系统 ${o.binding_check_min} 分钟内核对`,
              );
              if (r) onDone(r.id);
            }}
          >
            提交申请
          </button>
        </>
      )}
    >
      {can.error && <LoadError error={can.error} onRetry={can.reload} />}
      {!can.data ? (
        !can.error && <Loading />
      ) : devs.length ? (
        <div className="form-grid">
          <p className="sub full">扫码的是这户的模拟居民；居民端的真实居民要本人在居民端扫码，这里不能代替。</p>
          <Field label="扫哪台设备" required full htmlFor="sa-d" help="已安装、等绑定的入户设备">
            <select id="sa-d" className="select" value={d?.id} onChange={(e) => setDid(Number(e.target.value))}>
              {devs.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.type_name} {x.sn} · {x.community} {x.place}
                </option>
              ))}
            </select>
          </Field>
          <Field label="谁来扫" required full htmlFor="sa-r">
            <select id="sa-r" className="select" value={relation} onChange={(e) => setRelation(e.target.value)}>
              {Object.entries(o.relations).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          {elder && (
            <>
              <Field label="老人居住情况" required htmlFor="sa-l">
                <select id="sa-l" className="select" value={living} onChange={(e) => setLiving(e.target.value)}>
                  {Object.entries(o.living).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="紧急联系人手机" required htmlFor="sa-c">
                <input id="sa-c" className="input" value={contact} onChange={(e) => setContact(e.target.value)} />
              </Field>
            </>
          )}
        </div>
      ) : (
        <p className="sub">没有等绑定的入户设备。先在设备台账里把入户设备出库、登记安装到住户家。</p>
      )}
    </Modal>
  );
}
