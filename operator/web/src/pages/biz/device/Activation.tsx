import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Confirm, Sheet } from '../../../components/ui';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, type StatusMap, Tag, Timeline, useRows } from '../kit';

const STAGES: Stage[] = [
  { value: 'apply', label: '扫码申请' },
  { value: 'check', label: '信息核对' },
  { value: 'review', label: '人工审核' },
  { value: 'active', label: '激活' },
  { value: 'visit', label: '回访' },
];
const STATUS: StatusMap = {
  apply: ['待核对', 'soft'],
  check: ['核对中', 'solid'],
  review: ['待审核', 'warn'],
  active: ['已激活', 'ok'],
  visit: ['已回访', 'ok'],
  rejected: ['已驳回', 'danger'],
  unbound: ['已解绑', 'dim'],
};
const stageOfStatus = (s: string) => (s === 'rejected' ? 'review' : s === 'unbound' ? 'visit' : s);
const stageOf = (x: Row) => stageOfStatus(x.status);

interface Row {
  id: string;
  sn: string;
  device: string;
  resident: string;
  house: string;
  applicant: string;
  /** 需要人工审核的原因；空 = 核对通过直接激活 */
  why: string;
  at: string;
  status: string;
  log: { title: string; meta: string; note?: string }[];
}

const a = (
  i: number,
  sn: string,
  device: string,
  resident: string,
  house: string,
  applicant: string,
  why: string,
  at: string,
  status: string,
): Row => {
  const k = STAGES.findIndex((s) => s.value === stageOfStatus(status));
  return {
    id: `JH-${at.replace(/[- :]/g, '').slice(0, 4)}-${String(i).padStart(2, '0')}`,
    sn,
    device,
    resident,
    house,
    applicant,
    why,
    at,
    status,
    log: [
      { title: '扫码提交绑定申请', meta: `${at} · ${applicant}`, note: `${device} ${sn}` },
      ...(k >= 1 ? [{ title: '信息核对', meta: '系统', note: '房屋、实名、设备 SN 一致' }] : []),
      ...(k >= 2 && why ? [{ title: '转人工审核', meta: '系统', note: why }] : []),
      ...(status === 'rejected'
        ? [{ title: '审核驳回', meta: '王晓', note: '无法联系到老人本人确认，请子女陪同到物业办理' }]
        : []),
      ...(k >= 3 && status !== 'rejected' ? [{ title: '激活成功', meta: '设备已上线，开始上报数据' }] : []),
      ...(k >= 4 && status !== 'unbound' ? [{ title: '电话回访', meta: '客服 赵敏', note: '会用了，满意' }] : []),
      ...(status === 'unbound' ? [{ title: '解绑', meta: '11-06 · 李运营', note: '住户搬离，设备回收' }] : []),
    ],
  };
};

const INIT: Row[] = [
  a(
    1,
    'PB202601248',
    '银发陪伴终端',
    '王*华（82 岁）',
    '澍园小区 3 栋 2 单元 501',
    '女儿 王丽',
    '子女代老人绑定',
    '11-09 09:12',
    'review',
  ),
  a(
    2,
    'PB202601396',
    '银发陪伴终端',
    '刘*英（79 岁）',
    '汉阳老街社区 12 号',
    '儿子 刘强',
    '子女代老人绑定',
    '11-09 08:40',
    'review',
  ),
  a(3, 'YG202601322', '烟感报警器', '张*明', '梧桐里 5 栋 3 单元 302', '本人', '一户第 3 台', '11-08 19:20', 'review'),
  a(4, 'SJ202601507', '水浸传感器', '陈*', '锦绣花园 7 栋 1 单元 1202', '本人', '', '11-09 10:05', 'apply'),
  a(5, 'MJ202601803', '智能门禁卡', '周*平', '江景苑 2 栋 801', '本人', '', '11-09 09:58', 'check'),
  a(
    6,
    'PB202601433',
    '银发陪伴终端',
    '吴*兰（86 岁）',
    '澍园小区 9 栋 1 单元 201',
    '社区网格员 李娜',
    '网格员代独居老人绑定',
    '11-08 15:30',
    'active',
  ),
  a(7, 'YG202601211', '烟感报警器', '黄*', '澍园小区 3 栋 2 单元 501', '本人', '', '11-07 11:16', 'visit'),
  a(8, 'SJ202601455', '水浸传感器', '李*军', '锦绣花园 2 栋 1101', '本人', '', '11-07 09:02', 'visit'),
  a(
    9,
    'PB202601290',
    '银发陪伴终端',
    '赵*芳（77 岁）',
    '梧桐里 1 栋 602',
    '女儿 赵敏',
    '子女代老人绑定',
    '11-06 16:44',
    'visit',
  ),
  a(
    10,
    'MJ202601760',
    '智能门禁卡',
    '孙*',
    '江景苑 6 栋 1502',
    '租客',
    '租户绑定需业主同意',
    '11-06 14:10',
    'rejected',
  ),
  a(
    11,
    'PB202601177',
    '银发陪伴终端',
    '郑*（81 岁）',
    '汉阳老街社区 3 号',
    '儿子 郑凯',
    '子女代老人绑定',
    '11-05 10:20',
    'unbound',
  ),
  a(12, 'YG202601388', '烟感报警器', '马*', '锦绣花园 5 栋 3 单元 702', '本人', '', '11-05 09:36', 'active'),
  a(13, 'SJ202601612', '水浸传感器', '何*', '江景苑 3 栋 402', '本人', '一户第 2 台', '11-04 20:12', 'visit'),
  a(
    14,
    'PB202601511',
    '银发陪伴终端',
    '冯*珍（88 岁）',
    '澍园小区 11 栋 2 单元 101',
    '社区网格员 李娜',
    '网格员代独居老人绑定',
    '11-09 07:50',
    'apply',
  ),
];

/** 激活绑定：居民扫设备上的码，绑到自己家房屋，核对后激活；代老人绑、一户多台要人工审核；激活后回访。 */
export default function Activation() {
  const navigate = useNavigate();
  const [rows, patch] = useRows(INIT);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ row: Row; kind: 'reject' | 'unbind' } | null>(null);
  const cur = rows.find((x) => x.id === open);
  const step = (x: Row, status: string, title: string, msg: string, note?: string) =>
    patch(x.id, { status, log: [...x.log, { title, meta: '刚刚 · 你', note }] }, msg);

  return (
    <>
      <ListPage
        title="激活绑定"
        sub="设备 SN 绑定到居民和房屋后才激活；子女代老人绑定、一户多台、租户绑定要人工审核，激活后 3 天内电话回访"
        stages={STAGES}
        stageOf={stageOf}
        flowTitle="绑定流程"
        stats={[
          { label: '本周申请', value: rows.length, unit: '单' },
          {
            label: '待人工审核',
            value: rows.filter((x) => x.status === 'review').length,
            unit: '单',
            foot: '多为子女代老人绑定',
          },
          { label: '已激活', value: rows.filter((x) => ['active', 'visit'].includes(x.status)).length, unit: '台' },
          {
            label: '待回访',
            value: rows.filter((x) => x.status === 'active').length,
            unit: '户',
            foot: '激活后 3 天内',
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'need', label: '需审核', filter: (x: Row) => !!x.why },
          { value: 'old', label: '银发终端', filter: (x: Row) => x.device === '银发陪伴终端' },
          { value: 'end', label: '驳回 / 解绑', filter: (x: Row) => ['rejected', 'unbound'].includes(x.status) },
        ]}
        search={(x) => `${x.sn} ${x.resident} ${x.house} ${x.applicant}`}
        searchHint="搜 SN、居民、房屋"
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
          {
            title: '绑定到',
            render: (x) => (
              <>
                {x.resident}
                <span className="cell-sub">{x.house}</span>
              </>
            ),
          },
          { title: '申请人', render: (x) => x.applicant, nowrap: true },
          {
            title: '审核原因',
            render: (x) => (x.why ? <Tag tone="warn">{x.why}</Tag> : <span className="muted">—</span>),
          },
          { title: '申请时间', render: (x) => x.at, nowrap: true },
          { title: '状态', render: (x) => <Status map={STATUS} value={x.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${cur.device} · ${cur.resident}`}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <button className="btn" onClick={() => navigate('/device/ledger')}>
                看设备台账
              </button>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'apply' && (
                <button className="btn primary" onClick={() => step(cur, 'check', '开始核对', '已开始核对')}>
                  核对信息
                </button>
              )}
              {cur.status === 'check' &&
                (cur.why ? (
                  <button
                    className="btn primary"
                    onClick={() => step(cur, 'review', '核对通过，转人工审核', '已转人工审核', cur.why)}
                  >
                    核对通过，转审核
                  </button>
                ) : (
                  <button className="btn primary" onClick={() => step(cur, 'active', '核对通过，激活成功', '已激活')}>
                    核对通过并激活
                  </button>
                ))}
              {cur.status === 'review' && (
                <>
                  <button className="btn" onClick={() => setAsk({ row: cur, kind: 'reject' })}>
                    驳回
                  </button>
                  <button
                    className="btn primary"
                    onClick={() =>
                      step(cur, 'active', '审核通过，激活成功', '审核通过，设备已激活', '已电话联系老人本人确认')
                    }
                  >
                    审核通过
                  </button>
                </>
              )}
              {cur.status === 'active' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, 'visit', '电话回访', '回访已记录', '会用了，满意')}
                >
                  完成回访
                </button>
              )}
              {['active', 'visit'].includes(cur.status) && (
                <button className="btn" onClick={() => setAsk({ row: cur, kind: 'unbind' })}>
                  解绑
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(cur)} failed={['rejected', 'unbound'].includes(cur.status)} />
          </Section>
          <Section title="绑定信息">
            <KV
              items={{
                申请单号: <span className="mono">{cur.id}</span>,
                设备: cur.device,
                SN: <span className="mono">{cur.sn}</span>,
                居民: cur.resident,
                房屋: cur.house,
                申请人: cur.applicant,
                审核原因: cur.why || '无，核对通过即激活',
                申请时间: cur.at,
              }}
            />
          </Section>
          <Section title="处理记录">
            <Timeline
              items={cur.log.map((l, i) => ({
                ...l,
                state:
                  i === cur.log.length - 1 ? (['rejected', 'unbound'].includes(cur.status) ? 'bad' : 'now') : 'done',
              }))}
            />
          </Section>
        </Sheet>
      )}
      {ask && (
        <Confirm
          title={ask.kind === 'reject' ? '驳回绑定' : '解绑设备'}
          text={
            ask.kind === 'reject'
              ? '驳回后申请人会收到短信，按原因补材料后可重新扫码申请。'
              : '解绑后设备停止上报这户的数据，可回收或重新绑定给别的住户。'
          }
          need={ask.kind === 'reject' ? '驳回原因' : '解绑原因'}
          danger
          okText={ask.kind === 'reject' ? '驳回' : '解绑'}
          onClose={() => setAsk(null)}
          onOk={async (reason) => {
            if (ask.kind === 'reject') step(ask.row, 'rejected', '审核驳回', '已驳回', reason);
            else step(ask.row, 'unbound', '解绑', '已解绑', reason);
            return true;
          }}
        />
      )}
    </>
  );
}
