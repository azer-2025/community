import { Download, FileSpreadsheet, PencilLine, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, tokenStore } from '../../api/client';
import { Badge, Card, Empty, Loading, PageHead, useLoad, useToast } from '../../components';
import './sales.css';

interface Meta {
  formats: Record<string, string>;
  /** 收款流水（饿了么、收钱码账单）：一笔一行，没有商品 */
  ledgers: Record<string, string>;
  stores: { id: number; name: string }[];
  max_mb: number;
}
interface PeriodSum {
  start: string;
  end: string;
  items: number;
  quantity: number;
  amount_fen: number;
  /** 收款流水才有：这一天的营业额、笔数 */
  revenue_fen: number | null;
  orders: number | null;
  replaces: boolean;
}
interface Preview {
  format: string;
  format_name: string;
  kind: 'items' | 'ledger';
  header_line: number;
  columns: string[];
  periods: PeriodSum[];
  new_products: string[];
  notes: string[];
  rows: {
    line: number;
    day: string | null;
    name: string;
    category: string;
    quantity: number;
    amount_fen: number;
    stock: number | null;
  }[];
  total_rows: number;
  digest: string;
}
interface Imported {
  id: number;
  start: string;
  end: string;
  source: string;
  items: number;
  quantity: number;
  amount_fen: number;
  revenue_fen: number | null;
  orders: number | null;
}

const yuan = (fen: number) => (fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const span = (p: { start: string; end: string }) => (p.start === p.end ? p.start : `${p.start} ～ ${p.end}`);

/**
 * 销售数据（B2-56）：上传收银系统导出的报表（美团收银、银豹）或标准模板，先预览再导入；没有收银系统的去手工录（B5-51）。
 * 饿了么订单、微信 / 支付宝收款码账单是一笔一行的收款流水（D-225）：按天算营业额、笔数，不用选日期。
 */
export default function Sales() {
  const toast = useToast();
  const nav = useNavigate();
  const [meta] = useLoad(() => api<Meta>('/api/merchant/shop/meta'));
  const [storeId, setStoreId] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const store = storeId ?? meta?.stores[0]?.id ?? null;
  const [imported, reload] = useLoad(
    () => (store ? api<Imported[]>(`/api/merchant/shop/periods?store_id=${store}`) : Promise.resolve([])),
    [store],
  );
  if (!meta || store === null) return <Loading />;

  const form = (extra: Record<string, string> = {}) => {
    const body = new FormData();
    body.append('file', file as File);
    body.append('store_id', String(store));
    // 只选了一天时，开始、结束都是这一天
    if (start || end) {
      body.append('start_date', start || end);
      body.append('end_date', end || start);
    }
    for (const [k, v] of Object.entries(extra)) body.append(k, v);
    return body;
  };
  const doPreview = async () => {
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      setPreview(await api<Preview>('/api/merchant/shop/import/preview', { method: 'POST', body: form() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const doImport = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await api<{ periods: number; rows: number }>('/api/merchant/shop/import', {
        method: 'POST',
        body: form({ digest: preview.digest }),
      });
      toast(`已导入 ${r.rows} ${preview.kind === 'ledger' ? '笔' : '行'}，${r.periods} 个统计期`);
      setPreview(null);
      setFile(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const downloadTemplate = async () => {
    const res = await fetch('/api/merchant/shop/import-template', {
      headers: { Authorization: `Bearer ${tokenStore.get()}` },
    });
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: '销售数据模板.xlsx' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="page sl">
      <PageHead
        title="销售数据"
        sub="从收银系统、外卖平台、收款码导出报表上传，经营日报、补货建议按它算。支持美团收银、银豹、饿了么订单、微信和支付宝账单；没有收银系统的用标准模板自己整理"
      />
      <button type="button" className="sl-manual" onClick={() => nav('/manual')}>
        <PencilLine size={16} />
        没有收银系统？每天手工录一下营业额和笔数 →
      </button>
      <Card className="sl-up">
        {meta.stores.length > 1 && (
          <label className="sl-row">
            <span>门店</span>
            <select
              className="input"
              value={store}
              onChange={(e) => {
                setStoreId(Number(e.target.value));
                setPreview(null);
              }}
            >
              {meta.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="sl-row">
          <span>报表文件</span>
          <div className="sl-file">
            <button className="btn" onClick={() => input.current?.click()}>
              <Upload size={15} />
              {file ? '换一个文件' : '选择文件'}
            </button>
            {file ? <strong>{file.name}</strong> : <small>.xlsx 或 .csv，不超过 {meta.max_mb} MB</small>}
            <button className="link" onClick={downloadTemplate}>
              <Download size={14} />
              下载标准模板
            </button>
          </div>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv"
            hidden
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setError('');
              e.target.value = '';
            }}
          />
        </div>
        <div className="sl-row">
          <span>是哪几天的</span>
          <div className="sl-dates">
            <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            <i>到</i>
            <input className="input" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <p className="sl-note">
          美团收银、银豹的报表是一段时间的汇总，要选是哪天到哪天的；按天导出、每天传一次，日报最准。标准模板每行有日期，饿了么订单、微信和支付宝账单每笔有时间，都不用选。
        </p>
        {error && <p className="sl-error">{error}</p>}
        <div className="sl-go">
          <button className="btn primary" onClick={doPreview} disabled={!file || busy}>
            <FileSpreadsheet size={15} />
            {busy && !preview ? '正在读文件…' : '预览'}
          </button>
        </div>
      </Card>

      {preview && (
        <Card
          title={
            <span className="sl-title">
              预览
              <Badge tone="blue">{preview.format_name}</Badge>
            </span>
          }
          className="sl-preview"
        >
          {preview.kind === 'ledger' ? (
            <>
              <div className="sl-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th className="r">笔数</th>
                      <th className="r">营业额（元）</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {preview.periods.map((p) => (
                      <tr key={p.start}>
                        <td className="nowrap">{p.start}</td>
                        <td className="r">{p.orders}</td>
                        <td className="r">{yuan(p.revenue_fen ?? 0)}</td>
                        <td>{p.replaces && <Badge tone="orange">会覆盖上次导入的</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="sl-notes">
                <li>
                  认出的列：{preview.columns.join('、')}（表头在第 {preview.header_line} 行）
                </li>
                {preview.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <div className="sl-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>统计期</th>
                      <th className="r">商品</th>
                      <th className="r">销量</th>
                      <th className="r">销售金额（元）</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {preview.periods.map((p) => (
                      <tr key={p.start + p.end}>
                        <td className="nowrap">{span(p)}</td>
                        <td className="r">{p.items}</td>
                        <td className="r">{p.quantity}</td>
                        <td className="r">{yuan(p.amount_fen)}</td>
                        <td>{p.replaces && <Badge tone="orange">会覆盖上次导入的</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="sl-notes">
                <li>
                  认出的列：{preview.columns.join('、')}（表头在第 {preview.header_line} 行）
                </li>
                {preview.new_products.length > 0 && (
                  <li>
                    新商品 {preview.new_products.length} 个，导入时自动建：{preview.new_products.slice(0, 8).join('、')}
                    {preview.new_products.length > 8 && ' 等'}
                  </li>
                )}
                {preview.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
              <div className="sl-rows">
                <table className="table">
                  <thead>
                    <tr>
                      <th>行</th>
                      {preview.format === 'template' && <th>日期</th>}
                      <th>商品</th>
                      <th>分类</th>
                      <th className="r">销量</th>
                      <th className="r">金额（元）</th>
                      <th className="r">库存</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((x) => (
                      <tr key={x.line}>
                        <td className="muted">{x.line}</td>
                        {preview.format === 'template' && <td className="nowrap">{x.day}</td>}
                        <td>{x.name}</td>
                        <td className="muted">{x.category || '—'}</td>
                        <td className="r">{x.quantity}</td>
                        <td className="r">{yuan(x.amount_fen)}</td>
                        <td className="r muted">{x.stock ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {preview.kind === 'items' && preview.total_rows > preview.rows.length && (
            <p className="muted small">
              只显示前 {preview.rows.length} 行，共 {preview.total_rows} 行。
            </p>
          )}
          <div className="sl-go">
            <button className="btn" onClick={() => setPreview(null)} disabled={busy}>
              取消
            </button>
            <button className="btn primary" onClick={doImport} disabled={busy}>
              {busy ? '导入中…' : `确认导入 ${preview.total_rows} ${preview.kind === 'ledger' ? '笔' : '行'}`}
            </button>
          </div>
        </Card>
      )}

      <Card title="导入过的" className="sl-history">
        {!imported ? (
          <Loading />
        ) : imported.length === 0 ? (
          <Empty>还没有导入过销售数据</Empty>
        ) : (
          <div className="sl-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>统计期</th>
                  <th>来源</th>
                  <th className="r">商品 / 笔数</th>
                  <th className="r">销量</th>
                  <th className="r">金额（元）</th>
                </tr>
              </thead>
              <tbody>
                {imported.map((p) => (
                  <tr key={p.id}>
                    <td className="nowrap">{span(p)}</td>
                    <td>{p.source}</td>
                    <td className="r">{p.revenue_fen !== null && !p.items ? `${p.orders} 笔` : p.items}</td>
                    <td className="r">{p.revenue_fen !== null && !p.items ? '—' : p.quantity}</td>
                    <td className="r">{yuan(p.revenue_fen ?? p.amount_fen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
