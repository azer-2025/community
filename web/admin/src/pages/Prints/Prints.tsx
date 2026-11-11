import { Download } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { AdminPrint, AdminPrintPage, PrintStatus } from '../../api/prints';
import { Badge, Empty, Loading, PageHead, Pager, Segmented, type Tone, useLoad, useToast } from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './prints.css';

const PAGE_SIZE = 20;
const BASE = '/api/drawing/admin/prints';
const TONE: Record<PrintStatus, Tone> = {
  paid: 'orange',
  accepted: 'blue',
  printed: 'blue',
  arrived: 'green',
  picked: 'gray',
};
const yuan = (fen: number) => (fen % 100 ? (fen / 100).toFixed(2) : String(fen / 100));

/**
 * 冲印订单（B3-36）：居民付好款的 AI 绘画冲印单。
 * 冲印商先点「接单」，下载原图去印，印好点「印好了，送驿站」；驿站员收到点「已到驿站」（系统生成取件码，同时登记进驿站当天的入库，
 * 居民收到「可以取了」的消息），居民报码取走点「居民已取件」（B4-64）。一步一个角色，平台管理员能代点。
 */
export default function Prints() {
  const { me } = useSession();
  const toast = useToast();
  const first: PrintStatus | '' = me.role === 'printer' ? 'paid' : me.role === 'station' ? 'printed' : '';
  const [status, setStatus] = useState<PrintStatus | ''>(first);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<number | null>(null);
  const [data, reload, error] = useLoad(
    () =>
      api<AdminPrintPage>(`${BASE}?${new URLSearchParams({ status, page: String(page), size: String(PAGE_SIZE) })}`),
    [status, page],
  );

  const mine = (o: AdminPrint) => !!o.next && (me.role === 'admin' || o.next.role === me.role);
  const canDownload = me.role === 'printer' || me.role === 'admin';

  const next = async (o: AdminPrint) => {
    setBusy(o.id);
    try {
      const r = await api<AdminPrint>(`${BASE}/${o.id}/next`, { method: 'POST' });
      toast(r.status === 'arrived' ? `已到驿站，取件码 ${r.pickup_code}` : `已改为「${r.status_name}」`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(null);
    }
  };

  const download = async (o: AdminPrint) => {
    try {
      const { url } = await api<{ url: string; filename: string }>(`${BASE}/${o.id}/file`);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const options: { value: PrintStatus | ''; label: string }[] = [
    { value: '', label: '全部' },
    ...(['paid', 'accepted', 'printed', 'arrived', 'picked'] as PrintStatus[]).map((k) => ({
      value: k,
      label: data ? `${data.statuses[k]} ${data.counts[k]}` : k === 'paid' ? '待接单' : '…',
    })),
  ];

  return (
    <div className="page">
      <PageHead
        title="冲印订单"
        sub={
          me.role === 'station'
            ? '冲印店送来后点「已到驿站」，系统生成取件码、登记进今天的入库，并通知居民来取；居民报码取走后点「居民已取件」'
            : '居民付好款的 AI 绘画冲印单：先点「接单」，下载原图去印，印好送到小区驿站后点「印好了，送驿站」'
        }
      />
      <div className="card">
        <div className="card-head pr-head">
          <Segmented
            value={status}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
            options={options}
          />
        </div>
        {error ? (
          <Empty>冲印单没有加载出来：{error}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>{status ? `没有「${data.statuses[status]}」的冲印单` : '还没有冲印单'}</Empty>
        ) : (
          <>
            <table className="table pr-table">
              <thead>
                <tr>
                  <th>作品</th>
                  <th>尺寸 × 张数</th>
                  <th>住户</th>
                  <th>付款</th>
                  <th>状态</th>
                  <th className="r">操作</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <div className="pr-work">
                        {o.thumb ? <img src={o.thumb} alt="" /> : <span className="pr-ph" />}
                        <div>
                          <strong>#{o.id}</strong>
                          <span className="muted small">{o.work_name}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      {o.size_name} × {o.qty}
                      <div className="muted small">¥{yuan(o.amount_fen)}</div>
                    </td>
                    <td>
                      {o.resident.house}
                      <div className="muted small">
                        {o.resident.name} · 尾号 {o.resident.phone_tail}
                      </div>
                    </td>
                    <td className="muted small">{o.paid_at ? fmtTime(o.paid_at) : ''}</td>
                    <td>
                      <Badge tone={TONE[o.status]} dot>
                        {o.status_name}
                      </Badge>
                      {o.pickup_code && <div className="pr-code mono">取件码 {o.pickup_code}</div>}
                    </td>
                    <td className="r">
                      <div className="pr-ops">
                        {canDownload && (
                          <button className="btn sm" onClick={() => download(o)}>
                            <Download size={14} />
                            原图
                          </button>
                        )}
                        {mine(o) && o.next && (
                          <button className="btn sm primary" disabled={busy === o.id} onClick={() => next(o)}>
                            {o.next.label}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} size={PAGE_SIZE} total={data.total} unit="单" onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
