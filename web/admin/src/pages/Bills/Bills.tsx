import { FileSpreadsheet, Search, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { BillImportRecord, BillMeta, BillPage } from '../../api/bills';
import { api } from '../../api/client';
import { Badge, Empty, Loading, Modal, PageHead, Pager, Presence, Segmented, Stat, useLoad } from '../../components';
import { fmtTime } from '../../format';
import BillImport from './BillImport';
import './bills.css';

const PAGE_SIZE = 50;
type StatusFilter = '' | 'unpaid' | 'paid';

export const yuan = (fen: number) => (fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 });

/**
 * 账单与收缴（A2-58、A2-59，D-107、D-130）：物业财务导入每期账单，看哪些户待缴、已缴。
 * 收缴率、按楼栋统计、前台「标记已缴」在 A5-57 做。
 */
export default function Bills() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<StatusFilter>('');
  const [feeType, setFeeType] = useState('');
  const [building, setBuilding] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [meta] = useLoad(() => api<BillMeta>('/api/bills/meta'));
  const [imports, reloadImports] = useLoad(() => api<BillImportRecord[]>('/api/bills/imports'));
  const [data, reload] = useLoad(
    () =>
      api<BillPage>(
        `/api/bills?${new URLSearchParams({
          status,
          fee_type: feeType,
          ...(building ? { building_id: building } : {}),
          q: query,
          page: String(page),
          size: String(PAGE_SIZE),
        })}`,
      ),
    [status, feeType, building, query, page],
  );
  const [problems, setProblems] = useState<BillImportRecord | null>(null);

  if (params.has('import') && meta)
    return (
      <BillImport
        meta={meta}
        onBack={() => setParams({})}
        onImported={() => {
          reload();
          reloadImports();
        }}
      />
    );

  const latest = imports?.[0];
  const s = data?.summary;
  const filter = (set: () => void) => {
    set();
    setPage(1);
  };

  return (
    <div className="page">
      <PageHead
        title="账单与收缴"
        sub="物业收费软件每期导出的账单，按楼栋、单元、房号对房屋台账后导入；居民在公众号里看、缴"
        actions={
          <button className="btn primary" onClick={() => setParams({ import: '1' })} disabled={!meta}>
            <Upload size={15} />
            导入账单
          </button>
        }
      />

      {s && (
        <div className="stats">
          <Stat label="待缴账单" value={s.unpaid} unit="笔" foot={`共 ${yuan(s.unpaid_fen)} 元`} />
          <Stat label="已缴账单" value={s.paid} unit="笔" />
          <Stat label="涉及房屋" value={s.houses} unit="户" />
        </div>
      )}

      {latest && (
        <div className="card bl-last">
          <FileSpreadsheet size={22} strokeWidth={1.7} />
          <div>
            <b>{latest.filename}</b>
            <span className="muted">
              {' '}
              · {fmtTime(latest.created_at)} {latest.staff}导入
            </span>
            <p>
              {latest.total} 行：新账单 {latest.added} 笔{latest.updated > 0 && `、更新 ${latest.updated} 笔`}
              {latest.skipped > 0 && `、没变化 ${latest.skipped} 行`}
              {latest.failed > 0 && <span className="red">；{latest.failed} 行有错没导入</span>}
            </p>
          </div>
          {latest.failed > 0 && (
            <button className="btn sm" onClick={() => setProblems(latest)}>
              看没导入的行
            </button>
          )}
        </div>
      )}

      <div className="toolbar">
        <Segmented
          value={status}
          onChange={(v) => filter(() => setStatus(v))}
          options={[
            { value: '', label: '全部' },
            { value: 'unpaid', label: '待缴' },
            { value: 'paid', label: '已缴' },
          ]}
        />
        <select className="input sm" value={feeType} onChange={(e) => filter(() => setFeeType(e.target.value))}>
          <option value="">全部费用</option>
          {meta?.fee_types.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select className="input sm" value={building} onChange={(e) => filter(() => setBuilding(e.target.value))}>
          <option value="">全部楼栋</option>
          {data?.buildings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            filter(() => setQuery(q.trim()));
          }}
        >
          <Search size={15} />
          <input placeholder="房号，如 0302" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>

      <div className="card">
        {!data || !meta ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>
            {data.total === 0 && !query && !status ? '还没有账单，点右上角「导入账单」' : '没有符合条件的账单'}
          </Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>房屋</th>
                  <th>费用</th>
                  <th>计费周期</th>
                  <th className="r">应收（元）</th>
                  <th className="r">待缴（元）</th>
                  <th>到期日</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((b) => (
                  <tr key={b.id} className={b.status === 'paid' ? 'row-off' : ''}>
                    <td className="nowrap">
                      <strong>{b.house}</strong>
                    </td>
                    <td className="nowrap">{b.fee_type}</td>
                    <td className="nowrap" title={b.calc || undefined}>
                      {b.period}
                    </td>
                    <td className="r num">{b.amount}</td>
                    <td className="r num">{b.status === 'paid' ? '—' : yuan(b.due_fen)}</td>
                    <td className="nowrap muted">{b.due_date}</td>
                    <td className="nowrap">
                      {b.status === 'paid' ? (
                        <Badge tone="green">
                          {meta.status.paid} · {b.paid_via ? meta.paid_via[b.paid_via] : ''}
                        </Badge>
                      ) : b.counter_paid_fen > 0 ? (
                        <Badge tone="orange">部分已收</Badge>
                      ) : (
                        <Badge tone="gray">{meta.status.unpaid}</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} size={PAGE_SIZE} total={data.total} unit="笔" onChange={setPage} />
          </>
        )}
      </div>

      <Presence>
        {problems && (
          <Modal title={`${problems.failed} 行没有导入`} onClose={() => setProblems(null)} width={640}>
            <p className="muted bl-modal-lead">
              改好 Excel 后再导一次；已经导入的不会重复。房屋台账里没有的，先在「房屋与居民」里补上。
            </p>
            <table className="table compact">
              <thead>
                <tr>
                  <th className="r">行号</th>
                  <th>房号</th>
                  <th>原因</th>
                </tr>
              </thead>
              <tbody>
                {problems.problems.map((p) => (
                  <tr key={p.line}>
                    <td className="r muted">{p.line}</td>
                    <td className="nowrap">{p.house || '（空）'}</td>
                    <td className="red">{p.reasons.join('；')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Modal>
        )}
      </Presence>
    </div>
  );
}
