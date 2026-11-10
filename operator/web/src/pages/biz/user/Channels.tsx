import { Plus, QrCode } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LineChart } from '../../../components/charts';
import { Confirm, Field, Modal, Sheet } from '../../../components/ui';
import { CHANNELS, COMMUNITIES, communityName, series } from '../common';
import { KV, ListPage, Meter, Section, Status, type StatusMap, Tag, useRows, yuan } from '../kit';

const STATUS: StatusMap = {
  on: ['投放中', 'ok'],
  paused: ['已停用', 'dim'],
};
// 线上 / 线下渠道
const ONLINE = new Set<string>(['公众号文章', '业主群']);

interface Row {
  id: string;
  code: string;
  channel: string;
  community: string;
  owner: string;
  exposure: number;
  scans: number;
  signups: number;
  verified: number;
  firstOrders: number;
  cost: number;
  status: string;
  created: string;
  seed: number;
}

function make(): Row[] {
  const owners = ['王主任', '网格员 刘芳', '李运营', '王晓', '网格员 陈刚', '鲜邻生鲜'];
  const rows: Row[] = [];
  CHANNELS.forEach((ch, i) => {
    COMMUNITIES.slice(0, i % 2 ? 2 : 3).forEach((c, j) => {
      const k = rows.length;
      const exposure = 2400 + ((k * 739) % 5200);
      const scans = Math.round(exposure * (0.12 + ((k * 7) % 10) / 100));
      const signups = Math.round(scans * (0.38 + ((k * 3) % 9) / 50));
      const verified = Math.round(signups * 0.78);
      const firstOrders = Math.round(verified * (0.32 + (k % 5) / 40));
      rows.push({
        id: `ch${k + 1}`,
        code: `QD-${['WY', 'WG', 'GZ', 'YZ', 'SH', 'HD'][i]}-${String(j + 1).padStart(2, '0')}${c.id.toUpperCase()}`,
        channel: ch,
        community: c.id,
        owner: owners[i],
        exposure,
        scans,
        signups,
        verified,
        firstOrders,
        // 物料、地推补贴、活动场地等
        cost: [1200, 3600, 800, 0, 1500, 4200][i] + j * 300,
        status: k === 4 || k === 11 ? 'paused' : 'on',
        created: `2026-${k < 8 ? '09' : '10'}-${String(3 + ((k * 5) % 25)).padStart(2, '0')}`,
        seed: 17 + k * 13,
      });
    });
  });
  return rows;
}

const PER_ORDER = 8; // 渠道分润：每个新用户首单 ¥8
const cac = (r: Row) => (r.signups ? r.cost / r.signups + PER_ORDER * (r.firstOrders / r.signups) : 0);

/** 推广渠道：每个小区每种渠道一张渠道码，看拉新漏斗、获客成本，渠道首单分润进分润管理。 */
export default function Channels() {
  const [rows, patch, add] = useRows(make);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [stopping, setStopping] = useState(false);
  const navigate = useNavigate();
  const cur = rows.find((r) => r.id === open);
  const sum = (k: 'scans' | 'signups' | 'firstOrders' | 'cost') => rows.reduce((s, r) => s + r[k], 0);

  return (
    <>
      <ListPage
        title="推广渠道"
        sub="每个小区、每种推广方式一张渠道码，居民扫码注册自动记到渠道名下；首单按每单 ¥8 进分润"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> 新建渠道码
          </button>
        }
        stats={[
          {
            label: '本月扫码',
            value: sum('scans').toLocaleString('zh-CN'),
            unit: '次',
            foot: `${rows.length} 张渠道码`,
          },
          {
            label: '本月注册',
            value: sum('signups').toLocaleString('zh-CN'),
            unit: '人',
            foot: `扫码转化 ${((sum('signups') / sum('scans')) * 100).toFixed(1)}%`,
          },
          {
            label: '首单',
            value: sum('firstOrders').toLocaleString('zh-CN'),
            unit: '单',
            foot: `渠道分润 ${yuan(sum('firstOrders') * PER_ORDER)}`,
          },
          {
            label: '平均获客成本',
            value: yuan(Math.round((sum('cost') + sum('firstOrders') * PER_ORDER) / sum('signups'))),
            unit: '/人',
            foot: '物料投入 + 首单分润',
          },
        ]}
        tabs={[
          { value: 'all', label: '全部' },
          { value: 'off', label: '线下', filter: (r) => !ONLINE.has(r.channel) },
          { value: 'on', label: '线上', filter: (r) => ONLINE.has(r.channel) },
        ]}
        search={(r) => `${r.code} ${r.channel} ${communityName(r.community)} ${r.owner}`}
        searchHint="搜渠道码、小区、负责人"
        rows={rows}
        onRow={(r) => setOpen(r.id)}
        columns={[
          {
            title: '渠道',
            render: (r) => (
              <>
                <span className="cell-title">{r.channel}</span>
                <span className="cell-sub mono">{r.code}</span>
              </>
            ),
          },
          { title: '小区', render: (r) => communityName(r.community), nowrap: true },
          { title: '负责人', render: (r) => r.owner, nowrap: true },
          { title: '扫码', render: (r) => r.scans.toLocaleString('zh-CN'), align: 'r' },
          { title: '注册', render: (r) => r.signups.toLocaleString('zh-CN'), align: 'r' },
          { title: '首单', render: (r) => r.firstOrders, align: 'r' },
          { title: '注册转化', render: (r) => `${((r.signups / r.scans) * 100).toFixed(1)}%`, align: 'r' },
          { title: '获客成本', render: (r) => yuan(Math.round(cac(r))), align: 'r', nowrap: true },
          { title: '状态', render: (r) => <Status map={STATUS} value={r.status} /> },
        ]}
      />
      {cur && (
        <Sheet
          title={`${communityName(cur.community)} · ${cur.channel}`}
          width={620}
          onClose={() => setOpen(null)}
          extra={<Status map={STATUS} value={cur.status} />}
          footer={(close) => (
            <>
              <button className="btn" onClick={() => navigate('/finance/profit')}>
                看渠道分润单
              </button>
              <div className="grow" />
              <button className="btn" onClick={close}>
                关闭
              </button>
              {cur.status === 'on' ? (
                <button className="btn danger" onClick={() => setStopping(true)}>
                  停用渠道码
                </button>
              ) : (
                <button className="btn primary" onClick={() => patch(cur.id, { status: 'on' }, '渠道码已恢复投放')}>
                  恢复投放
                </button>
              )}
            </>
          )}
        >
          <Section title="拉新漏斗" extra={<span className="muted small">本月累计</span>}>
            <div className="stack">
              {(
                [
                  ['曝光', cur.exposure],
                  ['扫码', cur.scans],
                  ['注册', cur.signups],
                  ['实名', cur.verified],
                  ['首单', cur.firstOrders],
                ] as const
              ).map(([k, v]) => (
                <div className="row" key={k}>
                  <span style={{ width: 40 }} className="sub small">
                    {k}
                  </span>
                  <div className="grow">
                    <Meter value={v} max={cur.exposure} text={v.toLocaleString('zh-CN')} />
                  </div>
                </div>
              ))}
            </div>
          </Section>
          <Section title="近 14 天注册">
            <LineChart
              data={series(14, Math.max(4, Math.round(cur.signups / 30)), 0.02, 0.35, cur.seed)}
              x="label"
              series={[{ key: 'v', label: '注册人数' }]}
              height={180}
            />
          </Section>
          <Section title="渠道码与分润">
            <KV
              items={{
                渠道码: <span className="mono">{cur.code}</span>,
                类型: ONLINE.has(cur.channel) ? <Tag tone="solid">线上</Tag> : <Tag tone="soft">线下</Tag>,
                负责人: cur.owner,
                创建日期: cur.created,
                物料投入: yuan(cur.cost),
                分润规则: `新用户首单每单 ${yuan(PER_ORDER)}`,
                本月应分: yuan(cur.firstOrders * PER_ORDER),
                获客成本: `${yuan(Math.round(cac(cur)))} / 人`,
              }}
            />
          </Section>
        </Sheet>
      )}
      {cur && stopping && (
        <Confirm
          title="停用渠道码"
          text={`停用后扫 ${cur.code} 不再记到这个渠道，已注册用户和已产生的分润不受影响。`}
          okText="停用"
          danger
          need="停用原因"
          onOk={(reason) => {
            patch(cur.id, { status: 'paused' }, `已停用：${reason}`);
            return Promise.resolve(true);
          }}
          onClose={() => setStopping(false)}
        />
      )}
      {creating && (
        <NewCode
          onClose={() => setCreating(false)}
          onSave={(channel, community, owner, cost) => {
            const n = rows.length + 1;
            add(
              {
                id: `ch${n}`,
                code: `QD-NEW-${String(n).padStart(2, '0')}${community.toUpperCase()}`,
                channel,
                community,
                owner,
                exposure: 0,
                scans: 0,
                signups: 0,
                verified: 0,
                firstOrders: 0,
                cost,
                status: 'on',
                created: '2026-11-09',
                seed: n * 31,
              },
              '渠道码已生成，可下载二维码投放',
            );
          }}
        />
      )}
    </>
  );
}

function NewCode({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (channel: string, community: string, owner: string, cost: number) => void;
}) {
  const [channel, setChannel] = useState<string>(CHANNELS[0]);
  const [community, setCommunity] = useState<string>(COMMUNITIES[0].id);
  const [owner, setOwner] = useState('');
  const [cost, setCost] = useState(0);
  return (
    <Modal
      title="新建渠道码"
      onClose={onClose}
      width={520}
      footer={(close) => (
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={!owner.trim()}
            onClick={() => {
              onSave(channel, community, owner.trim(), cost);
              close();
            }}
          >
            <QrCode size={15} /> 生成
          </button>
        </>
      )}
    >
      <div className="form-grid">
        <Field label="推广方式" required htmlFor="ch-type">
          <select id="ch-type" className="select" value={channel} onChange={(e) => setChannel(e.target.value)}>
            {CHANNELS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="投放小区" required htmlFor="ch-comm">
          <select id="ch-comm" className="select" value={community} onChange={(e) => setCommunity(e.target.value)}>
            {COMMUNITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="负责人" required htmlFor="ch-owner">
          <input
            id="ch-owner"
            className="input"
            placeholder="如：网格员 刘芳"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          />
        </Field>
        <Field label="物料投入（元）" htmlFor="ch-cost">
          <input
            id="ch-cost"
            type="number"
            min={0}
            className="input"
            value={cost}
            onChange={(e) => setCost(Number(e.target.value))}
          />
        </Field>
        <Field label="分润规则" full help="渠道分润统一在分润管理按月结算">
          <span className="sub">新用户首单每单 {yuan(PER_ORDER)}</span>
        </Field>
      </div>
    </Modal>
  );
}
