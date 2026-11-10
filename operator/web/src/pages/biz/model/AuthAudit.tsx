import { useState } from 'react';
import { Confirm, Seg, Sheet } from '../../../components/ui';
import { DEVELOPERS, PROVIDERS } from '../common';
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
  useRows,
  wan,
} from '../kit';

/** 一条数据授权的生命周期 */
const STAGES: Stage[] = [
  { value: 'apply', label: '申请' },
  { value: 'approve', label: '审批' },
  { value: 'active', label: '生效' },
  { value: 'review', label: '定期复审' },
  { value: 'revoke', label: '到期回收' },
];
const STATUS: StatusMap = {
  apply: ['待补材料', 'soft'],
  approve: ['待审批', 'warn'],
  active: ['生效中', 'ok'],
  review: ['复审中', 'solid'],
  paused: ['已暂停', 'danger'],
  revoke: ['已回收', 'dim'],
};
const BASIS: Record<string, string> = { consent: '居民同意', contract: '合同约定', law: '法定职责' };

interface Grant {
  id: string;
  who: string;
  kind: '智能体' | '开发者' | '合作方';
  data: string;
  fields: string;
  purpose: string;
  basis: string;
  validTo: string;
  calls: number;
  status: string;
  reason?: string;
  log: { title: string; meta: string; note?: string }[];
}

interface Access {
  id: string;
  time: string;
  grant: string;
  who: string;
  data: string;
  action: string;
  count: number;
  abnormal?: string;
}

const G: [string, Grant['kind'], string, string, string, string, string, number][] = [
  [
    '政策问答助手',
    '智能体',
    '居民档案',
    '年龄、户籍、是否独居',
    '判断高龄津贴等政策是否适用',
    'consent',
    'active',
    18420,
  ],
  ['银发陪伴', '智能体', '居民档案', '年龄、紧急联系人电话', '独居老人异常时通知家属', 'consent', 'active', 6210],
  ['报修受理助手', '智能体', '工单', '报修内容、门牌号', '创建和查询报修工单', 'law', 'active', 9340],
  [PROVIDERS[1].name, '合作方', '工单', '报修内容、门牌号、联系电话', '上门维修', 'contract', 'active', 1260],
  [PROVIDERS[2].name, '合作方', '居民档案', '年龄、健康标签、住址', '居家养老上门服务', 'contract', 'review', 840],
  [DEVELOPERS[3].name, '开发者', '对话记录', '脱敏后对话文本', '物业费催缴助手效果优化', 'contract', 'approve', 0],
  ['物业费催缴助手', '智能体', '居民档案', '姓名、手机号、身份证号', '催缴物业费', 'contract', 'approve', 0],
  ['老人用药提醒', '智能体', '设备数据', '智能药盒开合记录', '漏服药提醒', 'consent', 'active', 3120],
  ['楚安智能设备有限公司', '合作方', '设备数据', '门禁、烟感运行状态', '设备运维', 'contract', 'active', 22800],
  [DEVELOPERS[2].name, '开发者', '对话记录', '原始对话文本', '社区法律咨询训练', 'contract', 'paused', 3200],
  ['社区法律咨询', '智能体', '居民档案', '房屋租赁登记', '租赁纠纷咨询', 'consent', 'apply', 0],
  ['四新街道社区卫生服务中心', '合作方', '居民档案', '慢病标签、签约医生', '家庭医生随访', 'law', 'active', 1530],
  ['旧版积分商城', '合作方', '居民档案', '手机号', '积分兑换通知', 'contract', 'revoke', 0],
];

function makeGrants(): Grant[] {
  return G.map(([who, kind, data, fields, purpose, basis, status, calls], i) => ({
    id: `AU-${String(i + 1).padStart(3, '0')}`,
    who,
    kind,
    data,
    fields,
    purpose,
    basis,
    validTo:
      status === 'revoke'
        ? '2026-10-31'
        : status === 'review'
          ? '2026-11-15'
          : `2027-${String(1 + (i % 12)).padStart(2, '0')}-28`,
    calls,
    status,
    reason:
      status === 'paused'
        ? '10-30 02:13 批量导出 3,200 条原始对话，超出「脱敏后使用」的约定'
        : status === 'revoke'
          ? '合同到期未续签，权限已回收'
          : undefined,
    log: [
      {
        title: '提交授权申请',
        meta: `10-${String(2 + i).padStart(2, '0')} · ${kind === '智能体' ? '李运营' : who}`,
        note: purpose,
      },
      ...(['active', 'review', 'paused', 'revoke'].includes(status)
        ? [{ title: '审批通过', meta: '合规 · 陈静', note: `依据：${BASIS[basis]}` }]
        : []),
      ...(status === 'review' ? [{ title: '到期前 15 天自动发起复审', meta: '11-01 · 系统' }] : []),
      ...(status === 'paused' ? [{ title: '暂停授权', meta: '10-30 · 陈静', note: '夜间批量导出原始对话' }] : []),
      ...(status === 'revoke' ? [{ title: '到期回收', meta: '10-31 · 系统' }] : []),
    ],
  }));
}

function makeAccess(grants: Grant[]): Access[] {
  const pick = (id: string) => grants.find((g) => g.id === id) as Grant;
  const L: [string, string, string, number, string?][] = [
    ['11-09 10:42', 'AU-001', '查询', 1],
    ['11-09 10:31', 'AU-003', '调用接口', 1],
    ['11-09 09:58', 'AU-004', '查询', 3],
    ['11-09 09:12', 'AU-002', '查询', 1],
    ['11-09 03:05', 'AU-009', '调用接口', 860],
    ['11-08 23:47', 'AU-004', '查询', 1, '读取了「身份证号」，授权范围只有报修内容、门牌号、电话'],
    ['11-08 16:20', 'AU-008', '调用接口', 42],
    ['11-08 14:03', 'AU-012', '查询', 12],
    ['11-08 02:41', 'AU-005', '导出', 1200, '凌晨批量导出 1,200 条老人档案，和上门服务需要的量不符'],
    ['11-07 18:11', 'AU-001', '查询', 1],
    ['11-07 11:30', 'AU-010', '调用接口', 15, '授权已暂停，仍在调用'],
    ['11-06 15:45', 'AU-003', '调用接口', 1],
    ['10-30 02:13', 'AU-010', '导出', 3200, '夜间批量导出原始对话 3,200 条，约定只能用脱敏文本'],
    ['10-29 09:10', 'AU-002', '查询', 1],
  ];
  return L.map(([time, g, action, count, abnormal], i) => ({
    id: `LOG-${String(5000 - i)}`,
    time,
    grant: g,
    who: pick(g).who,
    data: pick(g).data,
    action,
    count,
    abnormal,
  }));
}

/** 授权审计：谁在用居民的哪些数据、凭什么用、用了多少；异常访问要暂停或复审。 */
export default function AuthAudit() {
  const [grants, patch] = useRows(makeGrants);
  const [logs] = useRows(() => makeAccess(makeGrants()));
  const [view, setView] = useState<'grants' | 'logs' | 'abnormal'>('grants');
  const [open, setOpen] = useState<string | null>(null);
  const [pause, setPause] = useState(false);
  const cur = grants.find((g) => g.id === open);
  const bad = logs.filter((l) => l.abnormal);

  const step = (g: Grant, change: Partial<Grant>, title: string, msg: string, note?: string) =>
    patch(g.id, { ...change, log: [...g.log, { title, meta: '刚刚 · 你', note }] }, msg);

  const head = {
    title: '授权审计',
    sub: '智能体、开发者、合作方用居民数据都要有授权：说清用途和依据，到期复审；超范围、夜间批量导出会标成异常',
    actions: (
      <Seg
        value={view}
        onChange={setView}
        items={[
          { value: 'grants', label: '授权清单', count: grants.length },
          { value: 'logs', label: '访问日志', count: logs.length },
          { value: 'abnormal', label: '异常访问', count: bad.length },
        ]}
      />
    ),
    stats: [
      { label: '生效中的授权', value: grants.filter((g) => g.status === 'active').length, unit: '条' },
      {
        label: '待审批 / 复审',
        value: grants.filter((g) => ['approve', 'review'].includes(g.status)).length,
        unit: '条',
      },
      { label: '近 30 天访问', value: wan(grants.reduce((s, g) => s + g.calls, 0)), unit: '次' },
      { label: '异常访问', value: bad.length, unit: '次', foot: '超范围读取、夜间批量导出' },
    ],
  };

  return (
    <>
      {view === 'grants' ? (
        <ListPage
          key="grants"
          {...head}
          stages={STAGES}
          stageOf={(g) => (g.status === 'paused' ? 'active' : g.status)}
          flowTitle="授权流程"
          tabs={[
            { value: 'all', label: '全部' },
            ...(['智能体', '开发者', '合作方'] as const).map((k) => ({
              value: k,
              label: k,
              filter: (g: Grant) => g.kind === k,
            })),
          ]}
          search={(g) => `${g.id} ${g.who} ${g.data}`}
          searchHint="搜使用方、数据"
          rows={grants}
          onRow={(g) => setOpen(g.id)}
          columns={[
            {
              title: '使用方',
              render: (g) => (
                <>
                  <span className="cell-title">{g.who}</span>
                  <span className="cell-sub">
                    {g.kind} · <span className="mono">{g.id}</span>
                  </span>
                </>
              ),
            },
            {
              title: '数据',
              render: (g) => (
                <>
                  <span className="cell-title">{g.data}</span>
                  <span className="cell-sub">{g.fields}</span>
                </>
              ),
            },
            { title: '用途', render: (g) => <span className="sub">{g.purpose}</span> },
            { title: '依据', render: (g) => BASIS[g.basis], nowrap: true },
            { title: '有效期至', render: (g) => g.validTo, nowrap: true },
            { title: '近 30 天调用', render: (g) => wan(g.calls), align: 'r' },
            { title: '状态', render: (g) => <Status map={STATUS} value={g.status} /> },
          ]}
        />
      ) : (
        <ListPage
          key={view}
          {...head}
          search={(l) => `${l.who} ${l.data} ${l.grant}`}
          searchHint="搜使用方、数据"
          rows={view === 'abnormal' ? bad : logs}
          onRow={(l) => setOpen(l.grant)}
          empty="没有异常访问"
          columns={[
            { title: '时间', render: (l) => <span className="mono">{l.time}</span>, nowrap: true },
            { title: '使用方', render: (l) => <span className="cell-title">{l.who}</span> },
            { title: '数据', render: (l) => l.data, nowrap: true },
            { title: '操作', render: (l) => l.action, nowrap: true },
            { title: '条数', render: (l) => l.count.toLocaleString('zh-CN'), align: 'r' },
            { title: '对应授权', render: (l) => <span className="mono muted">{l.grant}</span>, nowrap: true },
            {
              title: '判断',
              render: (l) =>
                l.abnormal ? <span className="danger-text small">{l.abnormal}</span> : <Tag tone="ok">正常</Tag>,
            },
          ]}
        />
      )}
      {cur && (
        <Sheet
          title={`${cur.who} · ${cur.data}`}
          width={620}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {['active', 'review'].includes(cur.status) && (
                <button className="btn danger" onClick={() => setPause(true)}>
                  暂停授权
                </button>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'apply' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'approve' }, '材料齐全，转审批', '已转审批')}
                >
                  材料齐全，转审批
                </button>
              )}
              {cur.status === 'approve' && (
                <>
                  <button
                    className="btn"
                    onClick={() =>
                      step(
                        cur,
                        { status: 'revoke', reason: '申请的字段超出用途需要' },
                        '驳回申请',
                        '已驳回',
                        '申请的字段超出用途需要',
                      )
                    }
                  >
                    驳回
                  </button>
                  <button
                    className="btn primary"
                    onClick={() =>
                      step(cur, { status: 'active', validTo: '2027-11-09' }, '审批通过', '授权已生效，有效期一年')
                    }
                  >
                    审批通过
                  </button>
                </>
              )}
              {cur.status === 'active' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, { status: 'review' }, '发起复审', '已发起复审，使用方需说明近期用途')}
                >
                  发起复审
                </button>
              )}
              {cur.status === 'review' && (
                <>
                  <button
                    className="btn"
                    onClick={() => step(cur, { status: 'revoke', reason: '复审不通过' }, '回收授权', '已回收')}
                  >
                    回收
                  </button>
                  <button
                    className="btn primary"
                    onClick={() =>
                      step(cur, { status: 'active', validTo: '2027-11-15' }, '复审通过，续期一年', '已续期')
                    }
                  >
                    复审通过，续期
                  </button>
                </>
              )}
              {cur.status === 'paused' && (
                <>
                  <button className="btn" onClick={() => step(cur, { status: 'revoke' }, '回收授权', '已回收')}>
                    回收
                  </button>
                  <button
                    className="btn primary"
                    onClick={() => step(cur, { status: 'review', reason: undefined }, '整改后转复审', '已转复审')}
                  >
                    整改完成，转复审
                  </button>
                </>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip
              stages={STAGES}
              current={cur.status === 'paused' ? 'active' : cur.status}
              failed={cur.status === 'paused'}
            />
            {cur.reason && (
              <div className={`notice-bar mt${cur.status === 'paused' ? ' danger' : ''}`}>
                {cur.status === 'paused' ? '暂停原因' : '说明'}：{cur.reason}
              </div>
            )}
          </Section>
          <Section title="授权内容">
            <KV
              items={{
                授权编号: <span className="mono">{cur.id}</span>,
                使用方: `${cur.who}（${cur.kind}）`,
                数据: cur.data,
                可用字段: cur.fields,
                用途: cur.purpose,
                依据: BASIS[cur.basis],
                有效期至: cur.validTo,
                '近 30 天调用': `${wan(cur.calls)} 次`,
              }}
            />
          </Section>
          <Section title={`异常访问（${logs.filter((l) => l.grant === cur.id && l.abnormal).length}）`}>
            {logs.some((l) => l.grant === cur.id && l.abnormal) ? (
              <ul className="list">
                {logs
                  .filter((l) => l.grant === cur.id && l.abnormal)
                  .map((l) => (
                    <li key={l.id}>
                      <span className="mono muted small">{l.time}</span>
                      <span className="li-main danger-text">{l.abnormal}</span>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="muted small">没有异常</p>
            )}
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {cur && pause && (
        <Confirm
          title={`暂停「${cur.who}」的授权`}
          text="暂停后对方立即无法再读这类数据，智能体会改走兜底回答。"
          okText="暂停"
          danger
          need="暂停原因"
          onClose={() => setPause(false)}
          onOk={(reason) => {
            step(cur, { status: 'paused', reason }, '暂停授权', '已暂停授权', reason);
            return Promise.resolve(true);
          }}
        />
      )}
    </>
  );
}
