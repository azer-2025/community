import {
  BarChart3,
  Building2,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  HardHat,
  Headset,
  HeartHandshake,
  History,
  type LucideIcon,
  ShieldCheck,
  Siren,
  UserRoundCheck,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, download } from '../../api/client';
import { Badge, Card, Empty, Loading, Modal, PageHead, Presence, Segmented, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import './export.css';

interface Metric {
  key: string;
  label: string;
  value: string | number;
  note: string;
}
interface Dataset {
  key: string;
  title: string;
  group: string;
  desc: string;
  columns: string[];
  snapshot: boolean;
  personal: boolean;
  admin_only: boolean;
  rows: number;
}
interface Catalog {
  period: { start: string; end: string; label: string };
  metrics: Metric[];
  datasets: Dataset[];
}
interface Preview {
  columns: string[];
  rows: (string | number)[][];
  total: number;
}
interface ExportLog {
  id: number;
  at: string;
  staff: string;
  dataset: string;
  period: string;
  format: string;
  rows: number;
  masked: boolean;
}

type Preset = '7' | '30' | 'month' | 'last' | 'custom';
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function rangeOf(p: Preset): [string, string] {
  const t = new Date();
  const back = (n: number) => new Date(t.getFullYear(), t.getMonth(), t.getDate() - n);
  if (p === '7') return [ymd(back(6)), ymd(t)];
  if (p === '30') return [ymd(back(29)), ymd(t)];
  if (p === 'month') return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
  return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
}

const GROUPS: { name: string; color: string }[] = [
  { name: '报修', color: '#ff9500' },
  { name: '银发守护', color: '#ff2d55' },
  { name: '居民服务', color: '#30b0c7' },
  { name: '平台', color: '#5856d6' },
];
const ICONS: Record<string, LucideIcon> = {
  tickets: Wrench,
  ticket_events: ClipboardList,
  workers: HardHat,
  alerts: Siren,
  elders: HeartHandshake,
  residents: Building2,
  signups: UserRoundCheck,
  handoffs: Headset,
  audit: ShieldCheck,
};

export default function Export() {
  const toast = useToast();
  const [preset, setPreset] = useState<Preset>('30');
  const [custom, setCustom] = useState<[string, string]>(rangeOf('30'));
  const [mask, setMask] = useState(true);
  const [busy, setBusy] = useState('');
  const [previewing, setPreviewing] = useState<Dataset>();
  const [start, end] = preset === 'custom' ? custom : rangeOf(preset);
  const query = `start=${start}&end=${end}&mask=${mask}`;

  const [cat, , catError] = useLoad(() => api<Catalog>(`/api/export/catalog?start=${start}&end=${end}`), [start, end]);
  const [logs, reloadLogs] = useLoad(() => api<ExportLog[]>('/api/export/logs'));

  const run = async (id: string, path: string) => {
    setBusy(id);
    try {
      await download(path);
      reloadLogs();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const fetchData = (d: Dataset, format: 'csv' | 'xlsx') =>
    run(`${d.key}.${format}`, `/api/export/data/${d.key}?format=${format}&${query}`);

  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, items: cat?.datasets.filter((d) => d.group === g.name) ?? [] })).filter(
        (g) => g.items.length,
      ),
    [cat],
  );

  return (
    <div className="page">
      <PageHead
        title="数据导出"
        sub="按时间段导出 Excel / CSV，用于周报、月报和验收报告；每次导出都会留下记录"
        actions={
          <div className="ex-range">
            <Segmented
              value={preset}
              onChange={setPreset}
              options={[
                { value: '7', label: '近 7 天' },
                { value: '30', label: '近 30 天' },
                { value: 'month', label: '本月' },
                { value: 'last', label: '上月' },
                { value: 'custom', label: '自定义' },
              ]}
            />
            {preset === 'custom' && (
              <span className="ex-dates">
                <input
                  type="date"
                  className="input sm"
                  value={custom[0]}
                  max={custom[1]}
                  onChange={(e) => setCustom([e.target.value, custom[1]])}
                />
                <span className="muted">至</span>
                <input
                  type="date"
                  className="input sm"
                  value={custom[1]}
                  min={custom[0]}
                  onChange={(e) => setCustom([custom[0], e.target.value])}
                />
              </span>
            )}
          </div>
        }
      />

      {catError && <div className="ex-warn">{catError}</div>}
      {!cat ? (
        <Loading />
      ) : (
        <>
          <section className="ex-hero">
            <div className="ex-hero-head">
              <span className="ex-hero-ic">
                <BarChart3 size={24} />
              </span>
              <div className="grow">
                <h2>运营报表</h2>
                <p>一个 Excel 文件：第一张表是下面这些本期指标，之后 {cat.datasets.length} 份数据各占一张表</p>
              </div>
              <label className="switch-row ex-mask" title="关闭后导出完整手机号，导出记录里会标出">
                <input type="checkbox" className="switch" checked={mask} onChange={(e) => setMask(e.target.checked)} />
                手机号脱敏
              </label>
              <button
                className="btn primary ex-big"
                disabled={busy === 'report'}
                onClick={() => run('report', `/api/export/report?${query}`)}
              >
                <Download size={16} />
                {busy === 'report' ? '生成中…' : '导出运营报表'}
              </button>
            </div>
            {!mask && (
              <div className="ex-warn">
                将导出完整手机号。请只在确有需要时使用，文件不要外传；本次导出会在下方记录中标为「完整」。
              </div>
            )}
            <div className="ex-metrics">
              {cat.metrics.map((m) => (
                <div key={m.key} className="ex-metric">
                  <span>{m.label}</span>
                  <strong>{m.value}</strong>
                  <small>{m.note}</small>
                </div>
              ))}
            </div>
            <div className="ex-period">统计时段 {cat.period.label}（北京时间）</div>
          </section>

          {groups.map((g) => (
            <section key={g.name} className="ex-group">
              <h3 className="ex-group-title">
                <i style={{ background: g.color }} />
                {g.name}
              </h3>
              <div className="ex-grid">
                {g.items.map((d) => {
                  const Icon = ICONS[d.key] ?? FileSpreadsheet;
                  return (
                    <article key={d.key} className="ex-card">
                      <header>
                        <span className="ex-ic" style={{ color: g.color, background: `${g.color}1f` }}>
                          <Icon size={20} />
                        </span>
                        <div className="grow">
                          <h4>{d.title}</h4>
                          <span className="ex-count">
                            {d.snapshot ? '当前' : '本期'} <b>{d.rows.toLocaleString()}</b> 行 · {d.columns.length} 列
                          </span>
                        </div>
                        <div className="tags">
                          {d.snapshot && <Badge tone="blue">当前数据</Badge>}
                          {d.personal && <Badge tone="orange">含个人信息</Badge>}
                          {d.admin_only && <Badge tone="purple">仅平台管理员</Badge>}
                        </div>
                      </header>
                      <p>{d.desc}</p>
                      <div className="ex-cols">
                        {d.columns.slice(0, 6).map((c) => (
                          <span key={c}>{c}</span>
                        ))}
                        {d.columns.length > 6 && <span className="more">+{d.columns.length - 6}</span>}
                      </div>
                      <footer>
                        <button className="btn sm" onClick={() => setPreviewing(d)}>
                          <Eye size={14} />
                          预览
                        </button>
                        <span className="grow" />
                        <button className="btn sm" disabled={!!busy || !d.rows} onClick={() => fetchData(d, 'csv')}>
                          <FileText size={14} />
                          {busy === `${d.key}.csv` ? '导出中…' : 'CSV'}
                        </button>
                        <button
                          className="btn sm primary"
                          disabled={!!busy || !d.rows}
                          onClick={() => fetchData(d, 'xlsx')}
                        >
                          <FileSpreadsheet size={14} />
                          {busy === `${d.key}.xlsx` ? '导出中…' : 'Excel'}
                        </button>
                      </footer>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      <Card
        className="ex-logs"
        title={
          <span className="ex-logs-title">
            <History size={16} />
            导出记录
          </span>
        }
        extra={<span className="muted small">最近 30 次</span>}
        pad={false}
      >
        {!logs ? (
          <Loading />
        ) : !logs.length ? (
          <Empty>还没有导出过</Empty>
        ) : (
          <table className="table compact">
            <thead>
              <tr>
                <th>时间</th>
                <th>导出人</th>
                <th>数据</th>
                <th>统计时段</th>
                <th>格式</th>
                <th className="r">行数</th>
                <th>手机号</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{fmtTime(l.at, true)}</td>
                  <td>{l.staff}</td>
                  <td>{l.dataset}</td>
                  <td className="mono-soft">{l.period}</td>
                  <td>
                    <Badge tone={l.format === 'xlsx' ? 'green' : 'gray'}>{l.format === 'xlsx' ? 'Excel' : 'CSV'}</Badge>
                  </td>
                  <td className="r">{l.rows.toLocaleString()}</td>
                  <td>{l.masked ? <Badge>已脱敏</Badge> : <Badge tone="red">完整</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Presence>
        {previewing && (
          <PreviewModal
            dataset={previewing}
            query={query}
            busy={busy}
            onClose={() => setPreviewing(undefined)}
            onDownload={(f) => fetchData(previewing, f)}
          />
        )}
      </Presence>
    </div>
  );
}

function PreviewModal({
  dataset,
  query,
  busy,
  onClose,
  onDownload,
}: {
  dataset: Dataset;
  query: string;
  busy: string;
  onClose: () => void;
  onDownload: (f: 'csv' | 'xlsx') => void;
}) {
  const [data, , error] = useLoad(
    () => api<Preview>(`/api/export/data/${dataset.key}/preview?${query}`),
    [dataset.key, query],
  );
  return (
    <Modal
      title={`预览 · ${dataset.title}`}
      onClose={onClose}
      width={1080}
      footer={
        <>
          <span className="muted small grow">
            {data ? `共 ${data.total.toLocaleString()} 行，这里显示前 ${data.rows.length} 行` : ''}
          </span>
          <button className="btn" disabled={!!busy || !data?.total} onClick={() => onDownload('csv')}>
            <FileText size={15} />
            导出 CSV
          </button>
          <button className="btn primary" disabled={!!busy || !data?.total} onClick={() => onDownload('xlsx')}>
            <FileSpreadsheet size={15} />
            导出 Excel
          </button>
        </>
      }
    >
      {error ? (
        <div className="ex-warn">{error}</div>
      ) : !data ? (
        <Loading />
      ) : !data.rows.length ? (
        <Empty>这个时段没有数据</Empty>
      ) : (
        <div className="ex-preview">
          <table className="table compact">
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j}>{v === '' ? <span className="muted">—</span> : v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
