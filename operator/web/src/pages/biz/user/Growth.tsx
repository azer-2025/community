import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/client';
import { HBars, LineChart } from '../../../components/charts';
import { Card, LoadError, Loading, useLoad } from '../../../components/ui';
import { BizHead, Meter, StatRow } from '../kit';
import { pct } from '../live';

interface Overview {
  funnel_all: { key: string; name: string; count: number }[];
  funnel_30: { key: string; name: string; count: number }[];
  daily: { day: string; new: number; active: number }[];
  cohorts: { week: string; size: number; keep: (number | null)[] }[];
  communities: {
    id: number;
    name: string;
    households: number;
    registered: number;
    bound: number;
    mau: number;
    paid: number;
    elder: number;
  }[];
  mau: number;
  dormant: number;
  levels: Record<string, number>;
  total: number;
  /** 其中居民端的真实居民（在居民端打开过生活助手或下过单），其余是演示数据 */
  hub: number;
}

const NOTE: Record<string, string> = {
  register: '扫渠道码或直接注册',
  verify: '身份证 + 人脸核验',
  bind: '物业确认住户身份',
  use: '问过 AI 或下过服务单',
  order: '服务单验收评价完',
  member: '银卡 / 金卡（不含银发关怀）',
};

/** 用户增长：居民从注册到付费会员的每一步、日活、每周新用户留存、各小区渗透率。都按居民账户真实数据现算。 */
export default function Growth() {
  const navigate = useNavigate();
  const d = useLoad(() => api<Overview>('/api/growth/overview'));
  if (d.error) return <LoadError error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const x = d.data;
  const new30 = x.daily.reduce((s, r) => s + r.new, 0);
  const prev = x.cohorts.length >= 5 ? x.cohorts[x.cohorts.length - 5] : null;
  const households = x.communities.reduce((s, c) => s + c.households, 0);
  const bound = x.communities.reduce((s, c) => s + c.bound, 0);
  return (
    <div className="page">
      <BizHead
        title="用户增长"
        live
        sub={`居民从注册到成为付费会员的每一步；留存看每周注册的居民之后还回不回来（可疑注册不计）。其中居民端真实居民 ${x.hub} 人，其余是演示数据`}
        actions={
          <button className="btn" onClick={() => navigate('/user/channels')}>
            看推广渠道
          </button>
        }
      />
      <StatRow
        items={[
          {
            label: '注册居民',
            value: x.total.toLocaleString('zh-CN'),
            unit: '人',
            foot: `已绑房 ${bound.toLocaleString('zh-CN')}，覆盖 ${households.toLocaleString('zh-CN')} 户`,
          },
          { label: '近 30 天新增', value: new30.toLocaleString('zh-CN'), unit: '人', foot: '按注册时间' },
          {
            label: '月活',
            value: x.mau.toLocaleString('zh-CN'),
            unit: '人',
            foot: `近 30 天打开过；已绑房但沉睡 ${x.dormant} 人`,
          },
          {
            label: '4 周后还在用',
            value: prev?.keep[3] == null ? '—' : pct(prev.keep[3]),
            foot: prev ? `${prev.week.slice(5)} 那周注册的 ${prev.size} 人` : '',
          },
        ]}
      />
      <div className="grid g-2-1 mt">
        <Card title="近 30 天新增与活跃" hint="日活按右轴（人）">
          <LineChart
            data={x.daily.map((r) => ({ label: r.day.slice(5), 新增: r.new, 日活: r.active }))}
            x="label"
            series={[
              { key: '新增', label: '新增' },
              { key: '日活', label: '日活', dash: true, right: true },
            ]}
            fmtRight={(v) => Math.round(v).toLocaleString('zh-CN')}
            height={260}
          />
        </Card>
        <Card title="增长漏斗" hint="全部居民，累计">
          <div className="stack">
            {x.funnel_all.map((f, i) => (
              <div key={f.key}>
                <div className="row small">
                  <b>{f.name}</b>
                  <span className="muted grow">{NOTE[f.key]}</span>
                  {i > 0 && (
                    <span className="muted">
                      上一步 {x.funnel_all[i - 1].count ? Math.round((f.count / x.funnel_all[i - 1].count) * 100) : 0}%
                    </span>
                  )}
                </div>
                <Meter value={f.count} max={x.funnel_all[0].count || 1} text={f.count.toLocaleString('zh-CN')} />
              </div>
            ))}
          </div>
        </Card>
      </div>
      <div className="grid g-1-2 mt">
        <Card title="分小区渗透率" hint="已绑房居民 / 总户数">
          <HBars
            items={x.communities.map((c) => ({ name: c.name, value: c.households ? c.bound / c.households : 0 }))}
            fmt={(v) => `${(v * 100).toFixed(0)}%`}
          />
          <div className="table-wrap mt">
            <table className="table">
              <thead>
                <tr>
                  <th>小区</th>
                  <th className="r">注册</th>
                  <th className="r">月活</th>
                  <th className="r">付费会员</th>
                  <th className="r">银发关怀</th>
                </tr>
              </thead>
              <tbody>
                {x.communities.map((c) => (
                  <tr key={c.id}>
                    <td className="nowrap">{c.name}</td>
                    <td className="r num">{c.registered}</td>
                    <td className="r num">{c.mau}</td>
                    <td className="r num">{c.paid}</td>
                    <td className="r num">{c.elder}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="每周新用户留存" hint="注册后第 N 周还打开过的比例" flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>注册周</th>
                  <th className="r">新用户</th>
                  {x.cohorts.map((col, w) => (
                    <th key={col.week} className="c">
                      第 {w} 周
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {x.cohorts.map((c) => {
                  const keep = [c.size ? 1 : null, ...c.keep];
                  return (
                    <tr key={c.week}>
                      <td className="nowrap">{c.week.slice(5)} 周</td>
                      <td className="r num">{c.size}</td>
                      {x.cohorts.map((col, w) => {
                        const v = keep[w];
                        return (
                          <td
                            key={col.week}
                            className="c num"
                            style={
                              v == null
                                ? undefined
                                : {
                                    background: `color-mix(in srgb, var(--primary) ${Math.round(v * 28)}%, transparent)`,
                                  }
                            }
                          >
                            {v == null ? '' : `${Math.round(v * 100)}%`}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ padding: '8px 16px 12px' }}>
            第 0 周是注册当周；还没过完的周不算。
          </p>
        </Card>
      </div>
    </div>
  );
}
