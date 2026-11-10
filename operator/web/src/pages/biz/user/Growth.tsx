import { useNavigate } from 'react-router-dom';
import { HBars, LineChart } from '../../../components/charts';
import { Card } from '../../../components/ui';
import { COMMUNITIES, lastDays, seeded } from '../common';
import { BizHead, Meter, StatRow } from '../kit';

// 30 天新增、活跃
const TREND = (() => {
  const r = seeded(91);
  return lastDays(30).map((label, i) => {
    const weekend = [5, 6].includes((i + 2) % 7);
    return {
      label,
      新增: Math.round((62 + i * 1.6) * (weekend ? 1.25 : 1) * (0.85 + r() * 0.3)),
      活跃: Math.round((2150 + i * 22) * (weekend ? 1.12 : 1) * (0.94 + r() * 0.12)),
    };
  });
})();

const FUNNEL = [
  { name: '注册', value: 6528, note: '扫码或手机号注册' },
  { name: '实名', value: 5104, note: '身份证 + 人脸核验' },
  { name: '绑定房屋', value: 4386, note: '物业确认住户身份' },
  { name: '首次使用', value: 3297, note: '问过 AI 或下过服务单' },
  { name: '付费会员', value: 742, note: '会员月卡 / 银发守护' },
];

// 已注册户数（演示）
const REG: Record<string, number> = { c1: 1032, c2: 716, c3: 402, c4: 1011, c5: 488, c6: 97 };

// 按周新用户留存：第 0 周 100%，往后逐周
const COHORTS = [
  { week: '09-28 周', size: 412, keep: [1, 0.62, 0.51, 0.46, 0.43, 0.41] },
  { week: '10-05 周', size: 538, keep: [1, 0.58, 0.47, 0.42, 0.4] },
  { week: '10-12 周', size: 466, keep: [1, 0.64, 0.53, 0.48] },
  { week: '10-19 周', size: 497, keep: [1, 0.66, 0.55] },
  { week: '10-26 周', size: 521, keep: [1, 0.69] },
  { week: '11-02 周', size: 476, keep: [1] },
];

/** 用户增长：总量、拉新、活跃、留存、各小区渗透率。 */
export default function Growth() {
  const navigate = useNavigate();
  const monthNew = TREND.slice(-9).reduce((s, d) => s + d.新增, 0);
  return (
    <div className="page">
      <BizHead
        title="用户增长"
        sub="居民从注册到成为付费会员的每一步；留存看每周新用户之后还回不回来"
        actions={
          <button className="btn" onClick={() => navigate('/user/channels')}>
            看推广渠道
          </button>
        }
      />
      <StatRow
        items={[
          { label: '注册用户', value: '6,528', unit: '人', foot: '覆盖 6 个小区 5,680 户' },
          {
            label: '本月新增',
            value: monthNew.toLocaleString('zh-CN'),
            unit: '人',
            foot: '11-01 至今，比上月同期 +12.4%',
          },
          { label: '月活', value: '3,412', unit: '人', foot: '近 30 天打开过 App / 小程序' },
          { label: '次月留存', value: '58.6', unit: '%', foot: '9 月新用户 10 月还在用' },
        ]}
      />
      <div className="grid g-2-1 mt">
        <Card title="近 30 天新增与活跃" hint="活跃按右轴（人）">
          <LineChart
            data={TREND}
            x="label"
            series={[
              { key: '新增', label: '新增' },
              { key: '活跃', label: '日活', dash: true, right: true },
            ]}
            fmtRight={(v) => Math.round(v).toLocaleString('zh-CN')}
            height={260}
          />
        </Card>
        <Card title="增长漏斗" hint="累计">
          <div className="stack">
            {FUNNEL.map((f, i) => (
              <div key={f.name}>
                <div className="row small">
                  <b>{f.name}</b>
                  <span className="muted grow">{f.note}</span>
                  {i > 0 && <span className="muted">上一步 {((f.value / FUNNEL[i - 1].value) * 100).toFixed(0)}%</span>}
                </div>
                <Meter value={f.value} max={FUNNEL[0].value} text={f.value.toLocaleString('zh-CN')} />
              </div>
            ))}
          </div>
        </Card>
      </div>
      <div className="grid g-1-2 mt">
        <Card title="分小区渗透率" hint="已注册户数 / 总户数">
          <HBars
            items={COMMUNITIES.map((c) => ({ name: c.name, value: REG[c.id] / c.households }))}
            fmt={(v) => `${(v * 100).toFixed(0)}%`}
          />
          <p className="muted small mt">滨江一号尚未开通服务，渗透率低属正常。</p>
        </Card>
        <Card title="每周新用户留存" hint="之后第 N 周还在用的比例" flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>注册周</th>
                  <th className="r">新用户</th>
                  {[0, 1, 2, 3, 4, 5].map((w) => (
                    <th key={w} className="c">
                      第 {w} 周
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COHORTS.map((c) => (
                  <tr key={c.week}>
                    <td className="nowrap">{c.week}</td>
                    <td className="r num">{c.size}</td>
                    {[0, 1, 2, 3, 4, 5].map((w) => {
                      const v = c.keep[w];
                      return (
                        <td
                          key={w}
                          className="c num"
                          style={
                            v === undefined
                              ? undefined
                              : { background: `color-mix(in srgb, var(--primary) ${Math.round(v * 28)}%, transparent)` }
                          }
                        >
                          {v === undefined ? '' : `${Math.round(v * 100)}%`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
