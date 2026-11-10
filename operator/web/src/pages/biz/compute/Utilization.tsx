import { ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { HBars, LineChart } from '../../../components/charts';
import { Card } from '../../../components/ui';
import { BizHead, Meter, StatRow, Tag } from '../kit';
import HubUsage from './HubUsage';

/** 24 小时利用率：社区问答白天和晚饭后两个高峰，后半夜很闲 */
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const curve = (h: number, base: number, peak: number) => {
  const day = Math.exp(-((h - 10) ** 2) / 8) * 0.8 + Math.exp(-((h - 20) ** 2) / 5);
  return Math.min(0.98, base + (peak - base) * day);
};
const TREND = HOURS.map((h) => ({
  label: `${String(h).padStart(2, '0')}:00`,
  gpu: Number(curve(h, 0.12, 0.86).toFixed(3)),
  edge: Number(curve(h, 0.06, 0.72).toFixed(3)),
}));

interface Node {
  id: string;
  name: string;
  kind: '机房 GPU' | '边缘盒子';
  place: string;
  cards: number;
  avg: number;
  peak: number;
  idle: number;
  leased: boolean;
}

const NODES: Node[] = [
  {
    id: 'n1',
    name: 'GPU-A01',
    kind: '机房 GPU',
    place: '四新机房 A 区',
    cards: 8,
    avg: 0.62,
    peak: 0.94,
    idle: 5,
    leased: true,
  },
  {
    id: 'n2',
    name: 'GPU-A02',
    kind: '机房 GPU',
    place: '四新机房 A 区',
    cards: 8,
    avg: 0.58,
    peak: 0.91,
    idle: 6,
    leased: true,
  },
  {
    id: 'n3',
    name: 'GPU-B01',
    kind: '机房 GPU',
    place: '四新机房 B 区',
    cards: 8,
    avg: 0.47,
    peak: 0.88,
    idle: 7,
    leased: true,
  },
  {
    id: 'n4',
    name: 'GPU-B02',
    kind: '机房 GPU',
    place: '四新机房 B 区',
    cards: 8,
    avg: 0.44,
    peak: 0.85,
    idle: 8,
    leased: true,
  },
  {
    id: 'n5',
    name: 'GPU-B03',
    kind: '机房 GPU',
    place: '四新机房 B 区',
    cards: 8,
    avg: 0.29,
    peak: 0.71,
    idle: 11,
    leased: false,
  },
  {
    id: 'n6',
    name: 'EDGE-SY-01',
    kind: '边缘盒子',
    place: '澍园小区 3 号机房',
    cards: 4,
    avg: 0.41,
    peak: 0.83,
    idle: 7,
    leased: true,
  },
  {
    id: 'n7',
    name: 'EDGE-SY-02',
    kind: '边缘盒子',
    place: '澍园小区 3 号机房',
    cards: 4,
    avg: 0.38,
    peak: 0.8,
    idle: 8,
    leased: true,
  },
  {
    id: 'n8',
    name: 'EDGE-JX-01',
    kind: '边缘盒子',
    place: '锦绣花园物业楼',
    cards: 4,
    avg: 0.36,
    peak: 0.77,
    idle: 8,
    leased: true,
  },
  {
    id: 'n9',
    name: 'EDGE-JX-02',
    kind: '边缘盒子',
    place: '锦绣花园物业楼',
    cards: 4,
    avg: 0.22,
    peak: 0.6,
    idle: 12,
    leased: false,
  },
  {
    id: 'n10',
    name: 'EDGE-JJ-01',
    kind: '边缘盒子',
    place: '江景苑物业楼',
    cards: 4,
    avg: 0.33,
    peak: 0.74,
    idle: 9,
    leased: true,
  },
  {
    id: 'n11',
    name: 'EDGE-WT-01',
    kind: '边缘盒子',
    place: '梧桐里社区服务站',
    cards: 2,
    avg: 0.18,
    peak: 0.52,
    idle: 14,
    leased: false,
  },
  {
    id: 'n12',
    name: 'EDGE-LJ-01',
    kind: '边缘盒子',
    place: '汉阳老街社区服务站',
    cards: 2,
    avg: 0.21,
    peak: 0.55,
    idle: 13,
    leased: false,
  },
];
/** 日均利用率低于这个值、又还没挂闲时出租的节点，建议挂出去 */
const LOW = 0.35;

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

/** 算力利用率：看机房 GPU 和小区边缘盒子一天里忙闲，闲的挂到闲时出租。 */
export default function Utilization() {
  const navigate = useNavigate();
  const cards = NODES.reduce((s, n) => s + n.cards, 0);
  const avg = NODES.reduce((s, n) => s + n.avg * n.cards, 0) / cards;
  const idleCardHours = NODES.reduce((s, n) => s + n.idle * n.cards, 0);
  const low = NODES.filter((n) => n.avg < LOW && !n.leased);
  const peakHour = TREND.reduce((a, b) => (b.gpu > a.gpu ? b : a));
  const valley = TREND.reduce((a, b) => (b.gpu < a.gpu ? b : a));

  return (
    <div className="page">
      <BizHead
        title="算力利用率"
        sub="社区问答白天和晚饭后忙、后半夜闲；日均利用率低于 35% 的节点建议挂闲时出租"
        actions={
          <button className="btn primary" onClick={() => navigate('/compute/idle')}>
            去闲时出租撮合 <ArrowRight size={15} />
          </button>
        }
      />
      <HubUsage />
      <StatRow
        items={[
          { label: '日均利用率', value: pct(avg), foot: `${NODES.length} 个节点 · ${cards} 张卡` },
          { label: '峰值时段', value: peakHour.label, foot: `机房 GPU ${pct(peakHour.gpu)}` },
          {
            label: '每天闲置',
            value: idleCardHours.toLocaleString('zh-CN'),
            unit: '卡时',
            foot: '利用率低于 15% 的时长',
          },
          { label: '建议挂出租', value: low.length, unit: '个节点', foot: `谷值 ${valley.label}，${pct(valley.gpu)}` },
        ]}
      />
      <div className="grid g-2-1 mt">
        <Card title="24 小时利用率" hint="昨天（11-08）">
          <LineChart
            data={TREND}
            x="label"
            series={[
              { key: 'gpu', label: '机房 GPU', right: true },
              { key: 'edge', label: '边缘盒子', right: true, dash: true },
            ]}
            height={260}
            area={false}
          />
        </Card>
        <Card title="算力用在哪" hint="昨天卡时占比">
          <HBars
            items={[
              { name: '居民问答推理', value: 41 },
              { name: '物业 AI', value: 18 },
              { name: '开发者调用', value: 14 },
              { name: '闲时出租', value: 11 },
              { name: '知识库向量化', value: 5 },
              { name: '空闲', value: 11 },
            ]}
            fmt={(v) => `${v}%`}
          />
        </Card>
      </div>
      {low.length > 0 && (
        <div className="notice-bar mt">
          {low.map((n) => n.name).join('、')} 日均利用率低于 35%，还没挂闲时出租，夜里大约闲{' '}
          {low.reduce((s, n) => s + n.idle * n.cards, 0)} 卡时。
          <button className="link" onClick={() => navigate('/compute/idle')}>
            去挂单
          </button>
        </div>
      )}
      <Card title="节点" className="mt" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>节点</th>
                <th>类型</th>
                <th>位置</th>
                <th className="r">卡数</th>
                <th>日均利用率</th>
                <th className="r">峰值</th>
                <th className="r">每天闲置</th>
                <th>闲时出租</th>
              </tr>
            </thead>
            <tbody>
              {NODES.map((n) => (
                <tr key={n.id}>
                  <td className="cell-title mono">{n.name}</td>
                  <td className="nowrap">{n.kind}</td>
                  <td className="sub">{n.place}</td>
                  <td className="r">{n.cards}</td>
                  <td>
                    <Meter value={n.avg} />
                  </td>
                  <td className="r">{pct(n.peak)}</td>
                  <td className="r nowrap">{n.idle} 小时</td>
                  <td className="nowrap">
                    {n.leased ? (
                      <Tag tone="ok">已挂出</Tag>
                    ) : n.avg < LOW ? (
                      <button className="btn sm" onClick={() => navigate('/compute/idle')}>
                        可挂闲时出租
                      </button>
                    ) : (
                      <Tag tone="dim">未挂</Tag>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="分小区边缘盒子" className="mt" hint="日均利用率">
        <HBars
          items={['澍园小区', '锦绣花园', '江景苑', '梧桐里', '汉阳老街社区'].map((c, i) => ({
            name: c,
            value: [40, 29, 33, 18, 21][i],
          }))}
          fmt={(v) => `${v}%`}
        />
      </Card>
    </div>
  );
}
