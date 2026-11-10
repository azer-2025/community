import { Megaphone, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/client';
import { Card, Confirm, Field, Modal, MultiChips, Sheet, useLoad, useToast } from '../../../components/ui';
import { ASSET_OWNERS, CHANNELS, COMMUNITIES, DEVELOPERS, PROVIDERS } from '../common';
import { FlowStrip, KV, ListPage, Section, type Stage, Status, type StatusMap, Tag, Timeline, useRows } from '../kit';

/** 合作方开通门户账号要走的环节 */
const STAGES: Stage[] = [
  { value: 'apply', label: '申请开通' },
  { value: 'check', label: '资料审核' },
  { value: 'sign', label: '签门户协议' },
  { value: 'on', label: '已开通' },
];
const STATUS: StatusMap = {
  apply: ['待受理', 'soft'],
  check: ['审核中', 'solid'],
  sign: ['待签协议', 'warn'],
  on: ['已开通', 'ok'],
  off: ['已停用', 'dim'],
};
// 停用的账号在流程上停在「已开通」之后，归到最后一步统计
const stageOfStatus = (status: string) => (status === 'off' ? 'on' : status);
const stageOf = (r: Row) => stageOfStatus(r.status);

type Kind = '服务商' | '开发者' | '资产方' | '推广渠道' | '小区物业';
/** 门户里能开给合作方的功能 */
const FEATURES = ['分润确认', '对账单', '订单与工单', '数据看板', '接口文档', '资质上传', '公告'] as const;
type Feature = (typeof FEATURES)[number];
const DEFAULT_FEATURES: Record<Kind, Feature[]> = {
  服务商: ['分润确认', '对账单', '订单与工单', '资质上传', '公告'],
  开发者: ['分润确认', '对账单', '数据看板', '接口文档', '公告'],
  资产方: ['分润确认', '对账单', '数据看板', '接口文档', '公告'],
  推广渠道: ['分润确认', '数据看板', '公告'],
  小区物业: ['分润确认', '对账单', '数据看板', '公告'],
};

interface Row {
  id: string;
  party: string;
  kind: Kind;
  account: string;
  contact: string;
  features: Feature[];
  status: string;
  lastLogin: string;
  log: { title: string; meta: string; note?: string }[];
}

function make(): Row[] {
  const rows: Row[] = [];
  const add = (party: string, kind: Kind, status: string, contact: string, lastLogin: string) => {
    const i = rows.length + 1;
    const at = STAGES.findIndex((s) => s.value === stageOfStatus(status));
    rows.push({
      id: `PT-${String(i).padStart(3, '0')}`,
      party,
      kind,
      account: `hys-${kind === '服务商' ? 'sp' : kind === '开发者' ? 'dev' : kind === '资产方' ? 'ast' : kind === '推广渠道' ? 'ch' : 'pm'}${String(i).padStart(3, '0')}`,
      contact,
      features: [...DEFAULT_FEATURES[kind]],
      status,
      lastLogin: status === 'on' || status === 'off' ? lastLogin : '—',
      log: [
        { title: '提交开通申请', meta: '10-12 14:20 · 合作方' },
        ...(at >= 1 ? [{ title: '资料审核开始', meta: '10-13 09:10 · 李运营' }] : []),
        ...(at >= 2 ? [{ title: '资料审核通过', meta: '10-14 16:40 · 李运营' }] : []),
        ...(at >= 3 ? [{ title: '门户协议已签，账号开通', meta: '10-15 11:05 · 电子签' }] : []),
        ...(status === 'off'
          ? [{ title: '账号停用', meta: '11-03 10:00 · 陈静', note: '合作已终止，保留历史对账单只读' }]
          : []),
      ],
    });
  };
  const names = ['张经理', '刘主管', '王会计', '陈老师', '赵店长', '孙师傅', '周园长', '吴站长'];
  PROVIDERS.forEach((p, i) => {
    add(
      p.name,
      '服务商',
      ['on', 'on', 'on', 'on', 'on', 'on', 'sign', 'check'][i],
      names[i],
      `11-0${9 - (i % 5)} 0${8 + (i % 2)}:${10 + i * 6}`,
    );
  });
  DEVELOPERS.slice(1).forEach((d, i) => {
    add(
      d.name,
      '开发者',
      ['on', 'on', 'on', 'apply', 'check'][i],
      ['郑总', '何工', '钱工', '周明', '林晓雨'][i],
      `11-0${8 - i} 21:3${i}`,
    );
  });
  ASSET_OWNERS.forEach((o, i) => {
    add(
      o.name,
      '资产方',
      ['on', 'on', 'on', 'sign'][i],
      ['冯经理', '褚处长', '卫经理', '蒋经理'][i],
      `11-0${7 + (i % 3)} 10:2${i}`,
    );
  });
  CHANNELS.slice(0, 3).forEach((c, i) => {
    add(c, '推广渠道', ['on', 'on', 'off'][i], ['运营 韩磊', '网格员 沈娟', '业主代表 杨帆'][i], `11-0${3 + i} 19:00`);
  });
  COMMUNITIES.slice(0, 5).forEach((c, i) => {
    add(
      `${c.name}物业`,
      '小区物业',
      'on',
      ['王主任', '刘主任', '张主任', '周主任', '吴主任'][i],
      `11-0${4 + i} 09:4${i}`,
    );
  });
  return rows;
}

interface Notice {
  id: string;
  title: string;
  to: string;
  at: string;
  read: string;
}

/** 合作方门户：给服务商、开发者、资产方、渠道开门户账号，管他们能用哪些功能，发公告。 */
export default function PartnerPortal() {
  const navigate = useNavigate();
  const toast = useToast();
  const [rows, patch, add] = useRows(make);
  const [notices, setNotices] = useState<Notice[]>([
    { id: 'n1', title: '10 月分润单已生成，请在 11 月 8 日前确认', to: '全部合作方', at: '11-02 10:00', read: '18/21' },
    {
      id: 'n2',
      title: '分成规则 v3 公示：增值付费智能体开发者比例 70% → 72%',
      to: '开发者',
      at: '10-28 15:30',
      read: '4/4',
    },
    { id: 'n3', title: '冬季上门服务安全规范（含燃气检查要求）', to: '服务商', at: '10-25 09:00', read: '7/8' },
    {
      id: 'n4',
      title: '设备数据推送接口升级到 v2，旧接口 12 月 1 日停用',
      to: '资产方',
      at: '10-20 14:10',
      read: '3/4',
    },
  ]);
  const [open, setOpen] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const cur = rows.find((r) => r.id === open);
  const kinds: Kind[] = ['服务商', '开发者', '资产方', '推广渠道', '小区物业'];
  // 待确认分润单是实时的：分润管理里发给对方、对方还没确认的单子
  const bills =
    useLoad(() => api<{ rows: { party: string; status: string }[] }>('/api/finance/bills')).data?.rows ?? [];
  const pendingOf = (party: string) => bills.filter((b) => b.party === party && b.status === 'confirm').length;

  const step = (r: Row, status: string, title: string, msg: string, note?: string) =>
    patch(r.id, { status, log: [...r.log, { title, meta: '刚刚 · 你', note }] }, msg);

  return (
    <>
      <ListPage
        title="合作方门户"
        sub="合作方登录门户确认分润、看对账单和工单、上传资质；这里管谁能登录、能用哪些功能，以及给他们发公告"
        actions={
          <button className="btn primary" onClick={() => setInviting(true)}>
            <Plus size={16} /> 邀请开通
          </button>
        }
        stages={STAGES}
        stageOf={stageOf}
        flowTitle="门户开通流程"
        stats={[
          {
            label: '已开通账号',
            value: rows.filter((r) => r.status === 'on').length,
            unit: '个',
            foot: `共 ${rows.length} 家合作方`,
          },
          {
            label: '近 7 天登录',
            value: rows.filter((r) => r.status === 'on' && r.lastLogin >= '11-03').length,
            unit: '家',
          },
          {
            label: '待对方确认',
            value: bills.filter((b) => b.status === 'confirm').length,
            unit: '张分润单',
            foot: (
              <button className="link" onClick={() => navigate('/finance/profit')}>
                去分润管理
              </button>
            ),
          },
          {
            label: '待开通',
            value: rows.filter((r) => ['apply', 'check', 'sign'].includes(r.status)).length,
            unit: '家',
            foot: '受理、审核、签协议中',
          },
        ]}
        before={
          <Card
            title="门户公告"
            hint="合作方登录后首页可见"
            extra={
              <button className="btn sm" onClick={() => setPosting(true)}>
                <Megaphone size={14} /> 发布公告
              </button>
            }
            flush
          >
            <ul className="list">
              {notices.map((n) => (
                <li key={n.id}>
                  <div className="li-main">
                    <div className="li-title">{n.title}</div>
                    <div className="li-sub">
                      {n.at} · 发给 {n.to}
                    </div>
                  </div>
                  <span className="sub small nowrap">已读 {n.read}</span>
                </li>
              ))}
            </ul>
          </Card>
        }
        tabs={[
          { value: 'all', label: '全部' },
          ...kinds.map((k) => ({ value: k, label: k, filter: (r: Row) => r.kind === k })),
        ]}
        search={(r) => `${r.party} ${r.account} ${r.contact}`}
        searchHint="搜合作方、账号、联系人"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '合作方',
            render: (r) => (
              <>
                <span className="cell-title">{r.party}</span>
                <span className="cell-sub">
                  {r.contact} · <span className="mono">{r.account}</span>
                </span>
              </>
            ),
          },
          { title: '类型', render: (r) => r.kind, nowrap: true },
          { title: '开通的功能', render: (r) => <span className="sub">{r.features.join('、')}</span> },
          {
            title: '待确认',
            render: (r) => (pendingOf(r.party) ? <Tag tone="solid">{pendingOf(r.party)} 张</Tag> : '—'),
            align: 'c',
          },
          { title: '最近登录', render: (r) => <span className="sub">{r.lastLogin}</span>, nowrap: true },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={cur.party}
          width={600}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              {cur.status === 'on' && (
                <>
                  <button className="btn" onClick={() => toast(`已给 ${cur.contact} 发重置密码短信`)}>
                    重置密码
                  </button>
                  <button className="btn" onClick={() => setStopping(true)}>
                    停用
                  </button>
                </>
              )}
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'apply' && (
                <button className="btn primary" onClick={() => step(cur, 'check', '受理，开始审核资料', '已受理')}>
                  受理
                </button>
              )}
              {cur.status === 'check' && (
                <button className="btn primary" onClick={() => step(cur, 'sign', '资料审核通过', '已发门户协议给对方')}>
                  审核通过
                </button>
              )}
              {cur.status === 'sign' && (
                <button
                  className="btn primary"
                  onClick={() => step(cur, 'on', '门户协议已签，账号开通', '账号已开通，登录信息已短信发给对方')}
                >
                  模拟对方签署
                </button>
              )}
              {cur.status === 'off' && (
                <button className="btn primary" onClick={() => step(cur, 'on', '恢复账号', '账号已恢复')}>
                  恢复
                </button>
              )}
            </>
          )}
        >
          <Section title="走到哪一步">
            <FlowStrip stages={STAGES} current={stageOf(cur)} />
          </Section>
          <Section title="账号">
            <KV
              items={{
                门户账号: <span className="mono">{cur.account}</span>,
                类型: cur.kind,
                联系人: cur.contact,
                最近登录: cur.lastLogin,
                待确认分润单: pendingOf(cur.party) ? `${pendingOf(cur.party)} 张` : '无',
              }}
            />
          </Section>
          <Section title="能用的功能" extra={<span className="muted small">改完立即生效</span>}>
            <MultiChips
              options={FEATURES.map((f) => ({ value: f, label: f }))}
              value={cur.features}
              disabled={cur.status === 'off'}
              onChange={(v) => patch(cur.id, { features: v }, '功能权限已更新')}
            />
            <p className="muted small mt">
              门户里看到的数据只限这家合作方自己的：自己的分润单、自己的订单和工单、自己设备的数据。
            </p>
          </Section>
          <Section title="处理记录">
            <Timeline items={cur.log.map((l, i) => ({ ...l, state: i === cur.log.length - 1 ? 'now' : 'done' }))} />
          </Section>
        </Sheet>
      )}
      {stopping && cur && (
        <Confirm
          title={`停用 ${cur.party} 的门户账号？`}
          text="停用后对方不能再登录；历史对账单保留，恢复后可继续使用。"
          okText="停用"
          danger
          need="停用原因"
          onOk={(reason) => {
            step(cur, 'off', '账号停用', '已停用', reason);
            return Promise.resolve(true);
          }}
          onClose={() => setStopping(false)}
        />
      )}
      {posting && (
        <NoticeForm
          onClose={() => setPosting(false)}
          onSave={(n) => {
            setNotices((l) => [n, ...l]);
            toast('公告已发布到门户首页');
          }}
        />
      )}
      {inviting && (
        <InviteForm
          onClose={() => setInviting(false)}
          onSave={(party, kind, contact) => {
            add(
              {
                id: `PT-${String(rows.length + 1).padStart(3, '0')}`,
                party,
                kind,
                account: '审核通过后生成',
                contact,
                features: [...DEFAULT_FEATURES[kind]],
                status: 'apply',
                lastLogin: '—',
                log: [{ title: '运营发出邀请，等对方补资料', meta: '刚刚 · 你' }],
              },
              '邀请已发出',
            );
          }}
        />
      )}
    </>
  );
}

function NoticeForm({ onClose, onSave }: { onClose: () => void; onSave: (n: Notice) => void }) {
  const [title, setTitle] = useState('');
  const [to, setTo] = useState('全部合作方');
  return (
    <Modal
      title="发布公告"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!title.trim()}
            onClick={() => {
              onSave({ id: `n${Date.now()}`, title: title.trim(), to, at: '刚刚', read: '0' });
              close();
            }}
          >
            发布
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="标题" required full>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="发给" full>
          <select className="select" value={to} onChange={(e) => setTo(e.target.value)}>
            {['全部合作方', '服务商', '开发者', '资产方', '推广渠道'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

function InviteForm({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (party: string, kind: Kind, contact: string) => void;
}) {
  const [party, setParty] = useState('');
  const [kind, setKind] = useState<Kind>('服务商');
  const [contact, setContact] = useState('');
  return (
    <Modal
      title="邀请合作方开通门户"
      onClose={onClose}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!party.trim() || !contact.trim()}
            onClick={() => {
              onSave(party.trim(), kind, contact.trim());
              close();
            }}
          >
            发出邀请
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="合作方名称" required full>
          <input className="input" value={party} onChange={(e) => setParty(e.target.value)} />
        </Field>
        <Field label="类型">
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {(['服务商', '开发者', '资产方', '推广渠道', '小区物业'] as Kind[]).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="联系人" required>
          <input className="input" value={contact} onChange={(e) => setContact(e.target.value)} />
        </Field>
      </div>
      <p className="muted small mt">
        对方收到短信链接后补齐资料，进入「资料审核」。默认开通的功能按类型给，开通后可以改。
      </p>
    </Modal>
  );
}
