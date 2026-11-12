import { ArrowLeft, Download, Upload } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { BillImportRecord, BillImportRow, BillMeta, BillPreview } from '../../api/bills';
import { download, saveFile } from '../../api/client';
import {
  ActionBar,
  Badge,
  FileDrop,
  ImportDone,
  ImportSteps,
  PageHead,
  Pager,
  Segmented,
  Stat,
  type Tone,
  useImportFlow,
  useToast,
} from '../../components';

const PAGE_SIZE = 50;
type Filter = 'all' | BillImportRow['status'];

const STATUS: Record<BillImportRow['status'], { tone: Tone; text: string }> = {
  add: { tone: 'green', text: '新账单' },
  update: { tone: 'blue', text: '更新' },
  skip: { tone: 'gray', text: '没变化' },
  error: { tone: 'red', text: '有错' },
};

/** 默认到期日：下个月最后一天 */
function defaultDue() {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 2, 0);
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
}

/**
 * 导入物业账单（A2-59）：选费用类型和到期日 → 上传收费软件导出的 Excel → 预览核对（不写库）→ 确认导入 → 结果。
 * 表里写了费用类型、到期日的行按表里的；对不上房屋台账的行列出来、不导入。
 */
export default function BillImport({
  meta,
  onBack,
  onImported,
}: {
  meta: BillMeta;
  onBack: () => void;
  onImported: () => void;
}) {
  const toast = useToast();
  const [feeType, setFeeType] = useState(meta.fee_types[0]);
  const [due, setDue] = useState(defaultDue);
  const flow = useImportFlow<BillPreview, BillImportRecord>('/api/bills/import', onImported, {
    fee_type: feeType,
    due_date: due,
  });
  return (
    <div className="page">
      <PageHead
        title="导入账单"
        sub="物业收费软件导出的 Excel，先预览核对，确认后才写入"
        actions={
          <>
            <button className="btn" onClick={onBack}>
              <ArrowLeft size={15} />
              返回账单
            </button>
            <button
              className="btn"
              onClick={() => download('/api/bills/import-template').catch((e) => toast(e.message, 'err'))}
            >
              <Download size={15} />
              下载模板
            </button>
          </>
        }
      />
      <ImportSteps step={flow.step} />
      {flow.result ? (
        <Done result={flow.result} onAgain={flow.restart} onBack={onBack} />
      ) : flow.preview ? (
        <Preview
          preview={flow.preview}
          feeType={feeType}
          due={due}
          busy={flow.busy}
          onConfirm={flow.confirm}
          onRestart={flow.restart}
        />
      ) : (
        <>
          <div className="card bl-defaults">
            <label>
              <span>费用类型</span>
              <select className="input" value={feeType} onChange={(e) => setFeeType(e.target.value)}>
                {meta.fee_types.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <label>
              <span>到期日</span>
              <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} required />
            </label>
            <p className="muted">表里没写费用类型、到期日的行按这里的；写了的按表里的。</p>
          </div>
          <FileDrop
            busy={flow.busy}
            accept=".xlsx,.csv"
            hint={`支持 Excel（.xlsx）和 CSV，不超过 ${meta.import_max_mb} MB；上传后先预览，不会直接写入`}
            onPick={(f) => (due ? flow.check(f) : toast('先选到期日', 'err'))}
          >
            <ul>
              <li>
                楼栋、单元、房号按房屋台账对：「1栋」「1」都行，「0302」「302」都行；也可以整个写在房号里，如 1-2-302。
              </li>
              <li>一行一笔：一套房、一种费用、一个计费周期（起止月，最长 12 个月）。</li>
              <li>有面积和单价时核对「应收 = 面积 × 单价 × 月数」，居民在账单里能看到怎么算的。</li>
              <li>已收等于应收的记成前台已缴；部分已收的，居民只缴剩下的。</li>
              <li>同一期可以重复导入：还没缴的按新表更新，已缴的不改，不会多出账单。</li>
            </ul>
          </FileDrop>
        </>
      )}
    </div>
  );
}

function Preview({
  preview,
  feeType,
  due,
  busy,
  onConfirm,
  onRestart,
}: {
  preview: BillPreview;
  feeType: string;
  due: string;
  busy: boolean;
  onConfirm: () => void;
  onRestart: () => void;
}) {
  const [filter, setFilter] = useState<Filter>(preview.failed ? 'error' : 'all');
  const writing = preview.added + preview.updated;
  const counts: Record<Filter, number> = {
    all: preview.total,
    error: preview.failed,
    add: preview.added,
    update: preview.updated,
    skip: preview.skipped,
  };
  const options = (
    [
      ['all', '全部'],
      ['error', '有错'],
      ['add', '新账单'],
      ['update', '更新'],
      ['skip', '没变化'],
    ] as const
  )
    .filter(([v]) => v === 'all' || counts[v] > 0)
    .map(([value, label]) => ({ value, label: `${label} ${counts[value]}` }));
  return (
    <>
      <div className="stats">
        <Stat label="表里共" value={preview.total} unit="行" foot={preview.file} />
        <Stat label="新账单" value={preview.added} unit="笔" foot={`没写的按 ${feeType}、${due} 到期`} />
        <Stat label="更新" value={preview.updated} unit="笔" foot="已导入过、还没缴的" />
        <Stat label="涉及房屋" value={preview.houses} unit="户" />
        <Stat
          label="有错，不导入"
          value={preview.failed}
          unit="行"
          tone={preview.failed ? 'red' : undefined}
          foot={preview.failed ? '原因写在每行后面' : '没有错误'}
        />
      </div>
      <RowTable
        key={filter}
        rows={preview.rows}
        filter={filter}
        toolbar={<Segmented value={filter} onChange={setFilter} options={options} />}
      />
      <ActionBar
        note={
          preview.failed > 0
            ? `有错的 ${preview.failed} 行不会导入。可以改好表格重新上传；也可以先导入其余的，错行改好后再导一次，已导入的不会重复。`
            : '核对无误后点确认导入。'
        }
      >
        <button className="btn" onClick={onRestart} disabled={busy}>
          重新选择文件
        </button>
        <button className="btn primary" onClick={onConfirm} disabled={busy || writing === 0}>
          <Upload size={15} />
          {busy ? '正在导入…' : writing === 0 ? '没有要导入的行' : `确认导入 ${writing} 笔`}
        </button>
      </ActionBar>
    </>
  );
}

function Done({ result, onAgain, onBack }: { result: BillImportRecord; onAgain: () => void; onBack: () => void }) {
  return (
    <ImportDone
      actions={
        <>
          <button className="btn" onClick={onAgain}>
            继续导入
          </button>
          <button className="btn primary" onClick={onBack}>
            返回账单
          </button>
        </>
      }
    >
      新账单 <b>{result.added}</b> 笔、更新 <b>{result.updated}</b> 笔；没变化 <b>{result.skipped}</b> 行
      {result.failed > 0 && (
        <>
          ，有错没导入 <b className="red">{result.failed}</b> 行（回到账单页点「看没导入的行」）
        </>
      )}
      。
    </ImportDone>
  );
}

function RowTable({ rows, filter, toolbar }: { rows: BillImportRow[]; filter: Filter; toolbar: ReactNode }) {
  const [page, setPage] = useState(1);
  const list = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  const shown = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const problems = rows.filter((r) => r.status === 'error');
  return (
    <>
      <div className="toolbar imp-toolbar">
        {toolbar}
        {problems.length > 0 && (
          <button className="btn sm" onClick={() => saveProblems(problems)}>
            <Download size={14} />
            下载有错的行
          </button>
        )}
      </div>
      <div className="card">
        <table className="table compact imp-table">
          <thead>
            <tr>
              <th className="r">行号</th>
              <th>房屋</th>
              <th>费用</th>
              <th>计费周期</th>
              <th className="r">应收</th>
              <th className="r">已收</th>
              <th>到期日</th>
              <th>处理</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.line} className={r.status === 'error' ? 'imp-err' : r.status === 'skip' ? 'row-off' : ''}>
                <td className="r muted">{r.line}</td>
                <td className="nowrap">{r.house || '（空）'}</td>
                <td className="nowrap">{r.fee_type}</td>
                <td className="nowrap">{r.period}</td>
                <td className="r num">{r.amount}</td>
                <td className="r num muted">{r.paid === '0.00' ? '' : r.paid}</td>
                <td className="nowrap muted">{r.due_date}</td>
                <td className="nowrap">
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Badge>
                </td>
                <td className="imp-why">
                  {r.errors.map((e) => (
                    <span key={e} className="red">
                      {e}
                    </span>
                  ))}
                  {r.notes.map((n) => (
                    <span key={n} className="muted">
                      {n}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager page={page} size={PAGE_SIZE} total={list.length} unit="行" onChange={setPage} />
      </div>
    </>
  );
}

/** 有错的行连同原因存成 CSV（带 BOM，Excel / WPS 打开不乱码） */
function saveProblems(rows: BillImportRow[]) {
  const cell = (v: string | number | null) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    ['原行号', '房号', '费用类型', '计费周期', '应收', '已收', '原因'],
    ...rows.map((r) => [r.line, r.house, r.fee_type, r.period, r.amount, r.paid, r.errors.join('；')]),
  ];
  const text = `﻿${lines.map((l) => l.map(cell).join(',')).join('\n')}\n`;
  saveFile(new Blob([text], { type: 'text/csv;charset=utf-8' }), '账单导入_有错的行.csv');
}
