import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Confirm, Field, Modal, Sheet } from '../../../components/ui';
import { ASSET_OWNERS, COMMUNITIES } from '../common';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, type StatusMap, Timeline, useRows } from '../kit';

const TYPES = [
  { name: '智能门禁', model: 'CA-MJ300', prefix: 'MJ', owner: 0, years: 3 },
  { name: '烟感报警器', model: 'CA-YG12', prefix: 'YG', owner: 0, years: 5 },
  { name: '水浸传感器', model: 'CA-SJ05', prefix: 'SJ', owner: 0, years: 3 },
  { name: '银发陪伴终端', model: 'HY-PB2', prefix: 'PB', owner: 1, years: 2 },
  { name: '边缘算力盒子', model: 'JC-EB4090', prefix: 'EB', owner: 3, years: 3 },
  { name: '公共区域摄像头', model: 'CA-SX4M', prefix: 'SX', owner: 2, years: 3 },
] as const;

const STAGES: Stage[] = [
  { value: 'stock', label: '入库' },
  { value: 'out', label: '出库' },
  { value: 'install', label: '安装' },
  { value: 'active', label: '激活' },
  { value: 'use', label: '在用' },
];
const STATUS: StatusMap = {
  stock: ['在库', 'soft'],
  out: ['已出库', 'solid'],
  install: ['已安装', 'solid'],
  active: ['已激活', 'solid'],
  use: ['在用', 'ok'],
  fault: ['故障', 'danger'],
  scrap: ['已报废', 'dim'],
};
// 故障停在「在用」环节；报废单独算
const stageOf = (x: Row) => (x.status === 'fault' ? 'use' : x.status);

interface Row {
  id: string;
  sn: string;
  type: string;
  model: string;
  owner: string;
  community: string;
  place: string;
  status: string;
  inDate: string;
  warranty: string;
  log: { title: string; meta: string; note?: string }[];
}

const STEP_LOG: Record<string, [string, string]> = {
  out: ['出库', '仓管 刘强'],
  install: ['安装完成', '速修到家 安装师傅'],
  active: ['激活', '激活绑定'],
  use: ['投入使用', '系统'],
};

function make(): Row[] {
  const spec: [number, number, string, string][] = [
    [0, 0, '1 栋大门', 'use'],
    [0, 0, '东门车行口', 'use'],
    [0, 1, '南门', 'fault'],
    [1, 0, '3 栋 2 单元 501', 'use'],
    [1, 3, '7 栋 1 单元 1202', 'use'],
    [1, 4, '2 栋地下车库', 'install'],
    [2, 0, '3 号机房', 'use'],
    [2, 4, '地下室配电间', 'fault'],
    [3, 0, '3 栋 2 单元 501（独居老人）', 'use'],
    [3, 4, '老街 12 号（独居老人）', 'active'],
    [3, 2, '5 栋 3 单元 302', 'out'],
    [3, 1, '—', 'stock'],
    [3, 1, '—', 'stock'],
    [4, 0, '3 号机房', 'use'],
    [4, 3, '物业楼 2 层', 'use'],
    [4, 2, '社区服务站', 'install'],
    [5, 1, '中心花园', 'use'],
    [5, 3, '儿童游乐区', 'use'],
    [5, 5, '地库入口', 'scrap'],
    [2, 1, '—', 'stock'],
    [0, 2, '北门', 'out'],
  ];
  return spec.map(([t, c, place, status], i) => {
    const ty = TYPES[t];
    const month = 3 + (i % 6);
    const inDate = `2026-${String(month).padStart(2, '0')}-${String(8 + (i % 20)).padStart(2, '0')}`;
    const at = STAGES.findIndex((s) => s.value === (status === 'fault' ? 'use' : status));
    const reached = status === 'scrap' ? 4 : at;
    return {
      id: `dv${i + 1}`,
      sn: `${ty.prefix}2026${String(1100 + i * 37).padStart(5, '0')}`,
      type: ty.name,
      model: ty.model,
      owner: ASSET_OWNERS[ty.owner].name,
      community: status === 'stock' ? '—' : COMMUNITIES[c].name,
      place,
      status,
      inDate,
      warranty: `${2026 + ty.years}-${inDate.slice(5)}`,
      log: [
        { title: '入库', meta: `${inDate} · 仓管 刘强`, note: `${ty.name} ${ty.model}` },
        ...STAGES.slice(1, reached + 1).map((s) => ({
          title: STEP_LOG[s.value][0],
          meta: `2026-${String(Math.min(10, month + 1)).padStart(2, '0')} · ${STEP_LOG[s.value][1]}`,
        })),
        ...(status === 'fault' ? [{ title: '设备离线报警，已报修', meta: '11-08 22:14 · 运维监控' }] : []),
        ...(status === 'scrap' ? [{ title: '报废', meta: '11-02 · 陈静', note: '雷击损坏，无法维修' }] : []),
      ],
    };
  });
}

/** 设备台账：每台设备从入库到在用的全过程，谁的、装在哪、保修到什么时候。 */
export default function Ledger() {
  const navigate = useNavigate();
  const [rows, patch, add] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [scrapping, setScrapping] = useState<Row | null>(null);
  const cur = rows.find((x) => x.id === open);
  const step = (x: Row, status: string, title: string, msg: string, note?: string) =>
    patch(x.id, { status, log: [...x.log, { title, meta: '刚刚 · 你', note }] }, msg);
  const next: Record<string, [string, string]> = {
    stock: ['out', '出库'],
    out: ['install', '登记安装完成'],
    install: ['active', '激活'],
    active: ['use', '投入使用'],
  };
  const typeNames = TYPES.map((t) => t.name);

  return (
    <>
      <ListPage
        title="设备台账"
        sub="每台设备一条档案：入库、出库、安装、激活到在用；故障转运维监控，坏了修不好走报废"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 新增入库
          </button>
        }
        stages={STAGES}
        stageOf={stageOf}
        flowTitle="设备生命周期"
        stats={[
          { label: '近期变动', value: rows.length, unit: '台', foot: '全平台在网 918 台，这里列出近期有变动的' },
          { label: '在用', value: rows.filter((x) => x.status === 'use').length, unit: '台' },
          { label: '故障', value: rows.filter((x) => x.status === 'fault').length, unit: '台', foot: '已转运维监控' },
          {
            label: '两年内过保',
            value: rows.filter((x) => x.status !== 'scrap' && x.warranty < '2028-11-09').length,
            unit: '台',
            foot: '提前和资产方谈续保',
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          ...typeNames.map((t) => ({ value: t, label: t, filter: (x: Row) => x.type === t })),
        ]}
        search={(x) => `${x.sn} ${x.community} ${x.place} ${x.owner}`}
        searchHint="搜 SN、小区、位置"
        rows={rows}
        onRow={(x) => setOpen(x.id)}
        columns={[
          {
            title: '设备',
            render: (x) => (
              <>
                <span className="cell-title">{x.type}</span>
                <span className="cell-sub mono">{x.sn}</span>
              </>
            ),
          },
          { title: '型号', render: (x) => <span className="mono">{x.model}</span>, nowrap: true },
          { title: '资产方', render: (x) => <span className="sub">{x.owner}</span> },
          {
            title: '安装位置',
            render: (x) => (
              <>
                {x.community}
                <span className="cell-sub">{x.place}</span>
              </>
            ),
          },
          { title: '保修到', render: (x) => x.warranty, nowrap: true },
          { title: '状态', render: (x) => <Status map={STATUS} value={x.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${cur.type} · ${cur.sn}`}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {!['scrap', 'stock'].includes(cur.status) && (
                <button className="btn" onClick={() => setScrapping(cur)}>
                  报废
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'use' && (
                <button className="btn" onClick={() => step(cur, 'fault', '报修', '已报修，转运维监控派单')}>
                  报修
                </button>
              )}
              {cur.status === 'fault' && (
                <>
                  <button className="btn" onClick={() => navigate('/device/monitor')}>
                    去运维监控
                  </button>
                  <button className="btn primary" onClick={() => step(cur, 'use', '修好恢复在用', '已恢复在用')}>
                    修好了
                  </button>
                </>
              )}
              {cur.status === 'install' && (
                <button className="btn" onClick={() => navigate('/device/activation')}>
                  去激活绑定
                </button>
              )}
              {next[cur.status] && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, next[cur.status][0], next[cur.status][1], `已${next[cur.status][1]}`)}
                >
                  {next[cur.status][1]}
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(cur)} failed={cur.status === 'fault'} />
            {cur.status === 'scrap' && <div className="notice-bar mt">已报废，不再参与资产方对账和分成。</div>}
          </Section>
          <Section title="档案">
            <KV
              items={{
                SN: <span className="mono">{cur.sn}</span>,
                类型: cur.type,
                型号: cur.model,
                资产方: cur.owner,
                小区: cur.community,
                位置: cur.place,
                入库日期: cur.inDate,
                保修到: cur.warranty,
              }}
            />
          </Section>
          <Section title="生命周期记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state: i === cur.log.length - 1 ? (['fault', 'scrap'].includes(cur.status) ? 'bad' : 'now') : 'done',
              }))}
            />
          </Section>
        </Sheet>
      )}
      {scrapping && (
        <Confirm
          title="报废设备"
          text={`${scrapping.type} ${scrapping.sn} 报废后从台账移出在用统计，资产方对账里同步扣除。`}
          need="报废原因"
          danger
          okText="报废"
          onClose={() => setScrapping(null)}
          onOk={async (reason) => {
            step(scrapping, 'scrap', '报废', '已报废', reason);
            return true;
          }}
        />
      )}
      {creating && (
        <NewStock
          seq={rows.length}
          onClose={() => setCreating(false)}
          onOk={(x) => {
            add(x, '已入库');
            setCreating(false);
          }}
        />
      )}
    </>
  );
}

function NewStock({ seq, onClose, onOk }: { seq: number; onClose: () => void; onOk: (r: Row) => void }) {
  const [t, setT] = useState(0);
  const [owner, setOwner] = useState<string>(ASSET_OWNERS[TYPES[0].owner].name);
  const [sn, setSn] = useState('');
  const ty = TYPES[t];
  const code = sn.trim() || `${ty.prefix}2026${String(2000 + seq * 13).padStart(5, '0')}`;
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
            onClick={() =>
              onOk({
                id: `dv-new-${Date.now()}`,
                sn: code,
                type: ty.name,
                model: ty.model,
                owner,
                community: '—',
                place: '—',
                status: 'stock',
                inDate: '2026-11-09',
                warranty: `${2026 + ty.years}-11-09`,
                log: [{ title: '入库', meta: '2026-11-09 · 你', note: `${ty.name} ${ty.model}` }],
              })
            }
          >
            入库
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="设备类型" required htmlFor="ns-t">
          <select
            id="ns-t"
            className="select"
            value={t}
            onChange={(e) => {
              const i = Number(e.target.value);
              setT(i);
              setOwner(ASSET_OWNERS[TYPES[i].owner].name);
            }}
          >
            {TYPES.map((x, i) => (
              <option key={x.name} value={i}>
                {x.name} · {x.model}
              </option>
            ))}
          </select>
        </Field>
        <Field label="资产方" required htmlFor="ns-o">
          <select id="ns-o" className="select" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {ASSET_OWNERS.map((o) => (
              <option key={o.id}>{o.name}</option>
            ))}
          </select>
        </Field>
        <Field label="SN" full htmlFor="ns-sn" help={`不填按规则生成：${code}`}>
          <input id="ns-sn" className="input mono" value={sn} onChange={(e) => setSn(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
