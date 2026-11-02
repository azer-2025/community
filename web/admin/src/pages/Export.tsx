import { Download, FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { download } from '../api';
import { useSession } from '../session';
import { PageHead, Segmented, useToast } from '../ui';

const ITEMS = [
  { kind: 'tickets', title: '工单明细', desc: '工单来源（AI / 人工 / 呼救）、分类、紧急度、处理时长、是否超时、评分', admin: false },
  { kind: 'alerts', title: '呼救与告警记录', desc: '触发时间、老人、处置人、响应时长、处置结果', admin: false },
  { kind: 'audit', title: '智能体调用日志', desc: '每次工具调用的时间、智能体、工具、耗时、结果（仅平台管理员）', admin: true },
];

export default function Export() {
  const { me } = useSession();
  const toast = useToast();
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState('');
  const run = async (kind: string) => {
    setBusy(kind);
    try { await download(`/api/export/${kind}.csv?days=${days}`); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(''); }
  };
  return (
    <div className="page">
      <PageHead title="数据导出" sub="CSV 文件，可直接用 Excel 打开；用于周报和验收报告" actions={
        <Segmented value={days} onChange={setDays} options={[{ value: '7', label: '近 7 天' }, { value: '30', label: '近 30 天' }, { value: '90', label: '近 90 天' }]} />
      } />
      <div className="export-grid">
        {ITEMS.filter((i) => !i.admin || me.role === 'admin').map((i) => (
          <article key={i.kind} className="export-card">
            <span className="export-ic"><FileSpreadsheet size={22} /></span>
            <h3>{i.title}</h3>
            <p>{i.desc}</p>
            <button className="btn primary" disabled={busy === i.kind} onClick={() => run(i.kind)}><Download size={15} />{busy === i.kind ? '导出中…' : '导出'}</button>
          </article>
        ))}
      </div>
    </div>
  );
}
