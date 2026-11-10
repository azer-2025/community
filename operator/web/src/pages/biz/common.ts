/**
 * 业务运营模块共用的演示主体：小区、服务商、开发者、资产方、推广渠道。
 * 各页面引用同一份名字，跨页面能对得上（例如投诉里的服务商就是入驻审核里那家）。
 */

export const COMMUNITIES = [
  { id: 'c1', name: '澍园小区', households: 1260 },
  { id: 'c2', name: '江景苑', households: 980 },
  { id: 'c3', name: '梧桐里', households: 640 },
  { id: 'c4', name: '锦绣花园', households: 1520 },
  { id: 'c5', name: '汉阳老街社区', households: 860 },
  { id: 'c6', name: '滨江一号', households: 420 },
] as const;

/** 服务商（入驻到平台给居民提供服务的） */
export const PROVIDERS = [
  { id: 'p1', name: '汉阳安家家政服务有限公司', short: '安家家政', category: '家政保洁' },
  { id: 'p2', name: '武汉速修到家维修服务部', short: '速修到家', category: '家电维修' },
  { id: 'p3', name: '晴川颐养居家养老服务中心', short: '晴川颐养', category: '居家养老' },
  { id: 'p4', name: '四新街道社区卫生服务中心', short: '四新社卫', category: '健康医疗' },
  { id: 'p5', name: '鲜邻生鲜便利店（澍园店）', short: '鲜邻生鲜', category: '生鲜商超' },
  { id: 'p6', name: '江城洁净管道疏通工作室', short: '江城疏通', category: '管道疏通' },
  { id: 'p7', name: '小橙子托育中心', short: '小橙子托育', category: '托育托管' },
  { id: 'p8', name: '邻里快送跑腿服务部', short: '邻里快送', category: '跑腿代办' },
] as const;

/** 智能体开发者（第三方 ISV / 个人 / 自营团队） */
export const DEVELOPERS = [
  { id: 'd1', name: '汉阳澍自营团队', kind: '自营' },
  { id: 'd2', name: '武汉知行智能科技有限公司', kind: '企业' },
  { id: 'd3', name: '楚天数智信息技术有限公司', kind: '企业' },
  { id: 'd4', name: '江夏云帆软件工作室', kind: '企业' },
  { id: 'd5', name: '周明', kind: '个人' },
  { id: 'd6', name: '林晓雨', kind: '个人' },
] as const;

/** 资产方（设备厂商、出资方、物业） */
export const ASSET_OWNERS = [
  { id: 'o1', name: '楚安智能设备有限公司', kind: '设备厂商' },
  { id: 'o2', name: '汉阳城投资产管理有限公司', kind: '出资方' },
  { id: 'o3', name: '澍园物业服务有限公司', kind: '物业公司' },
  { id: 'o4', name: '江城算力科技有限公司', kind: '算力设备方' },
] as const;

export const CHANNELS = ['物业海报二维码', '网格员地推', '公众号文章', '业主群', '合作商户扫码', '线下活动'] as const;

export const communityName = (id: string) => COMMUNITIES.find((c) => c.id === id)?.name ?? id;
export const providerShort = (id: string) => PROVIDERS.find((p) => p.id === id)?.short ?? id;

/** 稳定的伪随机（同一个 seed 每次一样），用来生成趋势演示数据 */
export function seeded(seed: number) {
  let x = seed % 2147483647 || 1;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

/** 截至今天（11-09）往前 days 天的日期标签：['10-11', …, '11-09'] */
export function lastDays(days: number) {
  const end = new Date(2026, 10, 9);
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(end);
    d.setDate(end.getDate() - (days - 1 - i));
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
}

/** 生成一条有涨有落的趋势：base 起点，growth 每天涨幅（比例），noise 波动（比例） */
export function series(days: number, base: number, growth: number, noise: number, seed: number) {
  const r = seeded(seed);
  return lastDays(days).map((label, i) => ({
    label,
    v: Math.round(base * (1 + growth) ** i * (1 + (r() - 0.5) * 2 * noise)),
  }));
}
