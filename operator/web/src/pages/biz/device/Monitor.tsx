import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HBars, LineChart } from '../../../components/charts';
import { Card, Confirm, Field, Modal, Sheet } from '../../../components/ui';
import { lastDays, PROVIDERS } from '../common';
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
  type Tone,
  useRows,
} from '../kit';

const STAGES: Stage[] = [
  { value: 'alarm', label: '告警' },
  { value: 'ack', label: '确认' },
  { value: 'dispatch', label: '派运维单' },
  { value: 'fix', label: '处理中' },
  { value: 'recover', label: '恢复' },
  { value: 'close', label: '关闭' },
];
const STATUS: StatusMap = {
  alarm: ['新告警', 'danger'],
  ack: ['已确认', 'warn'],
  dispatch: ['已派单', 'solid'],
  fix: ['处理中', 'solid'],
  recover: ['已恢复', 'ok'],
  close: ['已关闭', 'dim'],
};
const KINDS: Record<string, [string, Tone]> = {
  offline: ['离线', 'danger'],
  battery: ['低电量', 'warn'],
  fault: ['故障', 'danger'],
  false: ['误报', 'soft'],
};

interface Row {
  id: string;
  device: string;
  sn: string;
  place: string;
  kind: string;
  level: '紧急' | '一般';
  at: string;
  status: string;
  provider?: string;
  order?: string;
  falseAlarm?: boolean;
  log: { title: string; meta: string; note?: string }[];
}

/** 能接运维单的服务商（家电维修、管道疏通类） */
const FIXERS = PROVIDERS.filter((p) => ['家电维修', '管道疏通'].includes(p.category));

const al = (
  i: number,
  device: string,
  sn: string,
  place: string,
  kind: string,
  level: Row['level'],
  at: string,
  status: string,
  provider?: string,
): Row => {
  const k = STAGES.findIndex((s) => s.value === status);
  const p = PROVIDERS.find((x) => x.id === provider);
  const order = p ? `PD-${at.replace(/[- :]/g, '')}` : undefined;
  return {
    id: `GJ-${String(1000 + i)}`,
    device,
    sn,
    place,
    kind,
    level,
    at,
    status,
    provider,
    order,
    log: [
      { title: `${KINDS[kind][0]}告警`, meta: `${at} · 运维平台`, note: `${device} ${sn}` },
      ...(k >= 1 ? [{ title: '值班确认', meta: '值班 周磊' }] : []),
      ...(k >= 2 && p
        ? [{ title: `派运维单给${p.short}`, meta: `运维单 ${order}`, note: '同步到派单履约，按维修 SLA 考核' }]
        : []),
      ...(k >= 3 ? [{ title: '师傅已到场处理', meta: `${p?.short ?? ''} 师傅` }] : []),
      ...(k >= 4 ? [{ title: '设备恢复在线', meta: '运维平台' }] : []),
      ...(k >= 5 ? [{ title: '关闭告警', meta: '值班 周磊', note: '回访住户确认正常' }] : []),
    ],
  };
};

const INIT: Row[] = [
  al(1, '水浸传感器', 'SJ202601285', '梧桐里 · 地下室配电间', 'fault', '紧急', '11-09 06:12', 'alarm'),
  al(2, '智能门禁', 'MJ202601174', '澍园小区 · 南门', 'offline', '紧急', '11-08 22:14', 'dispatch', 'p2'),
  al(3, '银发陪伴终端', 'PB202601433', '澍园小区 9 栋 1 单元 201', 'battery', '一般', '11-09 08:30', 'ack'),
  al(4, '烟感报警器', 'YG202601322', '梧桐里 5 栋 3 单元 302', 'false', '一般', '11-09 07:02', 'alarm'),
  al(5, '公共区域摄像头', 'SX202601762', '锦绣花园 · 儿童游乐区', 'offline', '一般', '11-08 20:41', 'fix', 'p2'),
  al(6, '边缘算力盒子', 'EB202601618', '江景苑 · 物业楼 2 层', 'offline', '紧急', '11-08 17:05', 'recover', 'p2'),
  al(7, '水浸传感器', 'SJ202601507', '锦绣花园 7 栋 1 单元 1202', 'fault', '紧急', '11-08 13:20', 'close', 'p6'),
  al(8, '银发陪伴终端', 'PB202601290', '梧桐里 1 栋 602', 'battery', '一般', '11-08 09:10', 'close'),
  al(9, '智能门禁', 'MJ202601211', '江景苑 · 东门车行口', 'fault', '紧急', '11-07 18:33', 'close', 'p2'),
  al(10, '烟感报警器', 'YG202601396', '汉阳老街社区 12 号', 'false', '一般', '11-07 12:05', 'close'),
  al(11, '银发陪伴终端', 'PB202601248', '澍园小区 3 栋 2 单元 501', 'offline', '紧急', '11-09 09:40', 'alarm'),
  al(12, '公共区域摄像头', 'SX202601319', '澍园小区 · 中心花园', 'offline', '一般', '11-07 08:50', 'close', 'p2'),
  al(13, '水浸传感器', 'SJ202601455', '锦绣花园 2 栋 1101', 'battery', '一般', '11-06 21:15', 'close'),
];

/** 全平台在网设备（与资产方对接里各项目已投放合计一致） */
const TOTAL = 918;
/** 近 7 天：每天离线台数和在线率（在线率波动小，画离线台数看得清） */
const OFFLINE = lastDays(7).map((label, i) => {
  const off = [26, 29, 23, 36, 39, 31, 34][i];
  return { label, off, rate: (TOTAL - off) / TOTAL };
});

/** 运维监控：设备在线率和告警；故障派运维单给维修服务商，修好恢复后关闭。 */
export default function Monitor() {
  const navigate = useNavigate();
  const [rows, patch] = useRows(INIT);
  const [open, setOpen] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState<Row | null>(null);
  const [falsing, setFalsing] = useState<Row | null>(null);
  const cur = rows.find((x) => x.id === open);
  const step = (x: Row, change: Partial<Row>, title: string, msg: string, note?: string) =>
    patch(x.id, { ...change, log: [...x.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const next: Record<string, [string, string, string]> = {
    alarm: ['ack', '确认告警', '已确认'],
    dispatch: ['fix', '师傅已到场处理', '已标记处理中'],
    fix: ['recover', '设备恢复在线', '设备已恢复'],
    recover: ['close', '关闭告警', '告警已关闭'],
  };
  const pending = rows.filter((x) => x.status !== 'close');

  return (
    <>
      <ListPage
        title="运维监控"
        sub="设备离线、低电量、故障实时告警；要上门的派运维单给维修服务商（同步到派单履约），恢复后回访关闭"
        stages={STAGES}
        stageOf={(x) => x.status}
        flowTitle="告警处理流程"
        stats={[
          {
            label: '设备在线率',
            value: `${(OFFLINE[6].rate * 100).toFixed(1)}%`,
            foot: `在线 ${TOTAL - OFFLINE[6].off} / 共 ${TOTAL} 台`,
          },
          { label: '今日告警', value: rows.filter((x) => x.at.startsWith('11-09')).length, unit: '条' },
          {
            label: '未关闭',
            value: pending.length,
            unit: '条',
            foot: `紧急 ${pending.filter((x) => x.level === '紧急').length} 条`,
          },
          { label: '平均恢复时长', value: '3.2', unit: '小时', foot: '近 7 天' },
        ]}
        before={
          <div className="grid g-2-1">
            <Card title="近 7 天离线设备" hint="虚线：在线率">
              <LineChart
                data={OFFLINE}
                x="label"
                series={[
                  { key: 'off', label: '离线台数' },
                  { key: 'rate', label: '在线率', right: true, dash: true },
                ]}
                fmtRight={(v) => `${(v * 100).toFixed(1)}%`}
                height={220}
              />
            </Card>
            <Card title="告警类型" hint="近 7 天">
              <HBars
                items={Object.entries(KINDS).map(([k, [name]]) => ({
                  name,
                  value: rows.filter((x) => x.kind === k).length,
                }))}
                fmt={(v) => `${v} 条`}
              />
            </Card>
          </div>
        }
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'urgent', label: '紧急', filter: (x: Row) => x.level === '紧急' },
          { value: 'open', label: '未关闭', filter: (x: Row) => x.status !== 'close' },
        ]}
        search={(x) => `${x.sn} ${x.device} ${x.place}`}
        searchHint="搜 SN、设备、位置"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '设备',
            render: (x) => (
              <>
                <span className="cell-title">{x.device}</span>
                <span className="cell-sub mono">{x.sn}</span>
              </>
            ),
          },
          { title: '位置', render: (x) => <span className="sub">{x.place}</span> },
          { title: '告警', render: (x) => <Tag tone={KINDS[x.kind][1]}>{KINDS[x.kind][0]}</Tag> },
          {
            title: '级别',
            render: (x) => (x.level === '紧急' ? <span className="danger-text">紧急</span> : '一般'),
            nowrap: true,
          },
          {
            title: '运维单',
            render: (x) => (x.order ? <span className="mono">{x.order}</span> : <span className="muted">—</span>),
          },
          { title: '时间', render: (x) => x.at, nowrap: true },
          { title: '状态', render: (x) => <Status map={STATUS} value={x.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${cur.device} · ${KINDS[cur.kind][0]}`}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {cur.order && (
                <button className="btn" onClick={() => navigate('/service/dispatch')}>
                  看派单履约
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {['alarm', 'ack'].includes(cur.status) && (
                <button className="btn" onClick={() => setFalsing(cur)}>
                  判为误报
                </button>
              )}
              {cur.status === 'ack' && (
                <>
                  <button
                    className="btn"
                    onClick={() =>
                      step(cur, { status: 'recover' }, '远程处理恢复', '已远程恢复', '通知住户充电 / 远程重启')
                    }
                  >
                    远程处理好了
                  </button>
                  <button className="btn primary" onClick={() => setDispatching(cur)}>
                    派运维单
                  </button>
                </>
              )}
              {next[cur.status] && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: next[cur.status][0] }, next[cur.status][1], next[cur.status][2])}
                >
                  {next[cur.status][1]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={cur.status} />
            {cur.falseAlarm && <div className="notice-bar mt">已判为误报，未派单。</div>}
          </Section>
          <Section title="告警">
            <KV
              items={{
                告警编号: <span className="mono">{cur.id}</span>,
                设备: cur.device,
                SN: <span className="mono">{cur.sn}</span>,
                位置: cur.place,
                类型: KINDS[cur.kind][0],
                级别: cur.level,
                发生时间: cur.at,
                运维单: cur.order ? `${cur.order}（${PROVIDERS.find((p) => p.id === cur.provider)?.short}）` : '未派单',
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {dispatching && (
        <Dispatch
          row={dispatching}
          onClose={() => setDispatching(null)}
          onOk={(pid) => {
            const p = PROVIDERS.find((x) => x.id === pid);
            const order = `PD-${Date.now().toString().slice(-8)}`;
            step(
              dispatching,
              { status: 'dispatch', provider: pid, order },
              `派运维单给${p?.short}`,
              `已派单 ${order}，同步到派单履约`,
              '按维修 SLA：紧急 2 小时到场，一般 24 小时',
            );
            setDispatching(null);
          }}
        />
      )}
      {falsing && (
        <Confirm
          title="判为误报"
          text="误报直接关闭告警，不派单；同一设备一周内误报 3 次会提示检查安装位置。"
          need="判断依据"
          okText="判为误报并关闭"
          onClose={() => setFalsing(null)}
          onOk={async (reason) => {
            step(falsing, { status: 'close', falseAlarm: true }, '判为误报，关闭', '已关闭', reason);
            return true;
          }}
        />
      )}
    </>
  );
}

function Dispatch({ row, onClose, onOk }: { row: Row; onClose: () => void; onOk: (pid: string) => void }) {
  const [pid, setPid] = useState<string>(row.device === '水浸传感器' ? FIXERS[1].id : FIXERS[0].id);
  return (
    <Modal
      title="派运维单"
      onClose={onClose}
      width={480}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn primary" onClick={() => onOk(pid)}>
            派单
          </button>
        </>
      )}
    >
      <div className="stack">
        <div className="sub">
          {row.device} {row.sn} · {row.place}
        </div>
        <Field label="派给" required htmlFor="mo-p" help="只列出接了维修类服务、资质有效的服务商">
          <select id="mo-p" className="select" value={pid} onChange={(e) => setPid(e.target.value)}>
            {FIXERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}（{p.category}）
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}
