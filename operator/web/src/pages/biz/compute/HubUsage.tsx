import { api } from '../../../api/client';
import { Card, Empty, Loading, useLoad } from '../../../components/ui';

/** 中台 ai_call 汇总的一行：某天 × 能力 × 模型（D-115） */
interface UsageRow {
  day: string;
  capability: string;
  model: string;
  calls: number;
  failed: number;
  input_tokens: number;
  output_tokens: number;
  images: number;
  cost_yuan: number;
}

const CAPABILITY: Record<string, string> = {
  vision: '看图',
  ocr: '文字识别',
  text_to_image: '文生图',
  image_edit: '改图',
  style_repaint: '风格重绘',
  asr: '语音识别',
  image_to_video: '图生视频',
};
const n = (v: number) => v.toLocaleString('zh-CN');

/**
 * 真实用量：中台每次调大模型都记一条（Token、估算费用），这里按模型汇总近 30 天。
 * 本页其余部分是演示数据；这一块是现取的真数据，中台连不上就照实显示原因。
 */
export default function HubUsage() {
  const { data, error } = useLoad(() => api<{ days: number; items: UsageRow[] }>('/api/pricing/hub-usage?days=30'));
  const head = (
    <>
      中台模型真实调用 <span className="tag soft">真实数据</span>
    </>
  );
  if (error)
    return (
      <Card title={head}>
        <div className="notice-bar danger">没取到：{error}</div>
      </Card>
    );
  if (!data)
    return (
      <Card title={head}>
        <Loading />
      </Card>
    );
  const byModel = new Map<string, UsageRow>();
  for (const r of data.items) {
    const k = `${r.capability}|${r.model}`;
    const a = byModel.get(k);
    if (a) {
      a.calls += r.calls;
      a.failed += r.failed;
      a.input_tokens += r.input_tokens;
      a.output_tokens += r.output_tokens;
      a.images += r.images;
      a.cost_yuan += r.cost_yuan;
    } else byModel.set(k, { ...r });
  }
  const rows = [...byModel.values()].sort((a, b) => b.cost_yuan - a.cost_yuan);
  const sum = (f: (r: UsageRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const days = new Set(data.items.map((r) => r.day)).size;
  return (
    <Card
      title={head}
      hint={`近 ${data.days} 天 · ${days} 天有调用 · 共 ${n(sum((r) => r.calls))} 次 · 估算 ¥${sum((r) => r.cost_yuan).toFixed(2)}（以百炼账单为准）`}
      flush
    >
      {rows.length === 0 ? (
        <Empty>近 {data.days} 天中台还没有调用过模型</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>能力</th>
                <th>模型</th>
                <th className="num">调用</th>
                <th className="num">失败</th>
                <th className="num">输入 Token</th>
                <th className="num">输出 Token</th>
                <th className="num">出图</th>
                <th className="num">估算费用</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.capability}|${r.model}`}>
                  <td className="nowrap">{CAPABILITY[r.capability] ?? r.capability}</td>
                  <td className="nowrap muted">{r.model}</td>
                  <td className="num">{n(r.calls)}</td>
                  <td className={`num${r.failed ? ' danger-text' : ' muted'}`}>{n(r.failed)}</td>
                  <td className="num">{n(r.input_tokens)}</td>
                  <td className="num">{n(r.output_tokens)}</td>
                  <td className="num">{r.images ? n(r.images) : '—'}</td>
                  <td className="num">¥{r.cost_yuan.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
