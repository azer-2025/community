import { ArrowLeft, CircleCheck, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { api, download, saveFile } from '../../api/client';
import type { ImportPreview, ImportResult, ImportRow } from '../../api/houses';
import { Badge, PageHead, Pager, Segmented, Stat, type Tone, useToast } from '../../components';

const PAGE_SIZE = 50;

type Filter = 'all' | 'error' | 'skip' | 'add';

/**
 * 导入物业的房屋居民表（B2-12～B2-15）：上传 → 预览核对（不写库）→ 确认导入 → 结果报告。
 * 确认时把预览返回的 digest 交回去，后端核对是同一个文件才写入。
 */
export default function HouseImport({ onBack, onImported }: { onBack: () => void; onImported: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async (f: File) => {
    const body = new FormData();
    body.append('file', f);
    setBusy(true);
    try {
      const p = await api<ImportPreview>('/api/houses/import/preview', { method: 'POST', body });
      setFile(f);
      setPreview(p);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!file || !preview) return;
    const body = new FormData();
    body.append('file', file);
    body.append('digest', preview.digest);
    setBusy(true);
    try {
      const r = await api<ImportResult>('/api/houses/import', { method: 'POST', body });
      setResult(r);
      onImported();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
  };

  const step = result ? 3 : preview ? 2 : 1;
  return (
    <div className="page">
      <PageHead
        title="导入房屋居民"
        sub="把物业的房屋和居民名单整理进 Excel 模板，先预览核对，确认后才写入"
        actions={
          <>
            <button className="btn" onClick={onBack}>
              <ArrowLeft size={15} />
              返回房屋列表
            </button>
            <button
              className="btn"
              onClick={() => download('/api/houses/import-template').catch((e) => toast(e.message, 'err'))}
            >
              <Download size={15} />
              下载模板
            </button>
          </>
        }
      />
      <ol className="imp-steps">
        {['上传文件', '预览核对', '导入结果'].map((label, i) => (
          <li key={label} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}>
            <b>{i + 1}</b>
            {label}
          </li>
        ))}
      </ol>
      {result ? (
        <Done result={result} onAgain={restart} onBack={onBack} />
      ) : preview ? (
        <Preview preview={preview} busy={busy} onConfirm={confirm} onRestart={restart} />
      ) : (
        <Pick busy={busy} onPick={check} />
      )}
    </div>
  );
}

function Pick({ busy, onPick }: { busy: boolean; onPick: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="imp-pick">
      <button
        type="button"
        className={`imp-drop${over ? ' over' : ''}`}
        disabled={busy}
        onClick={() => ref.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) onPick(f);
        }}
      >
        <span className="imp-drop-ic">
          {busy ? <span className="spinner" /> : <FileSpreadsheet size={26} strokeWidth={1.8} />}
        </span>
        <strong>{busy ? '正在检查…' : '把填好的模板拖到这里，或点击选择文件'}</strong>
        <small>支持 Excel（.xlsx）和 CSV；上传后先预览，不会直接写入</small>
      </button>
      <input
        ref={ref}
        type="file"
        accept=".xlsx,.csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
      <div className="card imp-tips">
        <h3>填写要点</h3>
        <ul>
          <li>每行填一位居民，一户有几位居民就填几行；只登记空房屋时姓名、手机号都不填。</li>
          <li>楼栋、单元、房号必填；房号开头的 0 要保留（如 0301），模板里这一列已设成文本。</li>
          <li>手机号 11 位，居民用它在居民端登录绑定房屋。</li>
          <li>关系选业主、家属或租户；不填时房屋第一位居民算业主，其余算家属。</li>
          <li>系统里已登记过的居民（同一房屋同一手机号）会跳过，可以放心重复导入。</li>
        </ul>
      </div>
    </div>
  );
}

const STATUS: Record<ImportRow['status'], { tone: Tone; text: (r: ImportRow) => string }> = {
  add: {
    tone: 'green',
    text: (r) => (r.new_house ? (r.phone ? '新房屋 + 居民' : '新房屋') : '新居民'),
  },
  skip: { tone: 'gray', text: () => '跳过' },
  error: { tone: 'red', text: () => '有错' },
};

function Preview({
  preview,
  busy,
  onConfirm,
  onRestart,
}: {
  preview: ImportPreview;
  busy: boolean;
  onConfirm: () => void;
  onRestart: () => void;
}) {
  const [filter, setFilter] = useState<Filter>(preview.errors ? 'error' : 'all');
  const adding = preview.total - preview.skipped - preview.errors;
  const counts: Record<Filter, number> = {
    all: preview.total,
    error: preview.errors,
    skip: preview.skipped,
    add: adding,
  };
  const options = (
    [
      ['all', '全部'],
      ['error', '有错'],
      ['skip', '跳过'],
      ['add', '导入'],
    ] as const
  )
    .filter(([v]) => v === 'all' || counts[v] > 0)
    .map(([value, label]) => ({ value, label: `${label} ${counts[value]}` }));
  return (
    <>
      <div className="stats">
        <Stat label="表里共" value={preview.total} unit="行" foot={preview.file} />
        <Stat label="新增房屋" value={preview.houses} unit="户" />
        <Stat label="新增居民" value={preview.residents} unit="人" />
        <Stat label="跳过" value={preview.skipped} unit="行" foot="系统里已登记，或表里重复的空房屋行" />
        <Stat
          label="有错，不导入"
          value={preview.errors}
          unit="行"
          tone={preview.errors ? 'red' : undefined}
          foot={preview.errors ? '原因写在每行后面' : '没有错误'}
        />
      </div>
      {/* key 随筛选变：切换筛选时回到第一页 */}
      <RowTable
        key={filter}
        rows={preview.rows}
        filter={filter}
        toolbar={<Segmented value={filter} onChange={setFilter} options={options} />}
      />
      <div className="imp-bar">
        <p>
          {preview.errors > 0
            ? `有错的 ${preview.errors} 行不会导入。可以改好表格重新上传；也可以先导入其余的行，错行改好后再导一次，已导入的会自动跳过。`
            : '核对无误后点确认导入。'}
        </p>
        <button className="btn" onClick={onRestart} disabled={busy}>
          重新选择文件
        </button>
        <button className="btn primary" onClick={onConfirm} disabled={busy || adding === 0}>
          <Upload size={15} />
          {busy ? '正在导入…' : adding === 0 ? '没有可导入的行' : `确认导入 ${adding} 行`}
        </button>
      </div>
    </>
  );
}

function Done({ result, onAgain, onBack }: { result: ImportResult; onAgain: () => void; onBack: () => void }) {
  return (
    <>
      <div className="card imp-done">
        <CircleCheck size={40} strokeWidth={1.6} />
        <div>
          <h2>导入完成</h2>
          <p>
            新增房屋 <b>{result.houses}</b> 户、居民 <b>{result.residents}</b> 人；跳过 <b>{result.skipped}</b> 行
            {result.errors > 0 && (
              <>
                ，有错没导入 <b className="red">{result.errors}</b> 行
              </>
            )}
            。
          </p>
        </div>
        <div className="imp-done-act">
          <button className="btn" onClick={onAgain}>
            继续导入
          </button>
          <button className="btn primary" onClick={onBack}>
            返回房屋列表
          </button>
        </div>
      </div>
      {result.rows.length > 0 && (
        <RowTable rows={result.rows} filter="all" toolbar={<h3 className="imp-sub">这些行没有导入</h3>} />
      )}
    </>
  );
}

function RowTable({ rows, filter, toolbar }: { rows: ImportRow[]; filter: Filter; toolbar: ReactNode }) {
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
              <th className="r">面积</th>
              <th>姓名</th>
              <th>手机号</th>
              <th>关系</th>
              <th>处理</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.line} className={r.status === 'error' ? 'imp-err' : r.status === 'skip' ? 'row-off' : ''}>
                <td className="r muted">{r.line}</td>
                <td className="nowrap">
                  {r.building}
                  {r.unit && `${r.unit}单元`}
                  {r.room}
                </td>
                <td className="r muted nowrap">{r.area != null ? `${r.area} ㎡` : ''}</td>
                <td className="nowrap">{r.name}</td>
                <td className="nowrap mono-soft">{r.phone}</td>
                <td className="nowrap">{r.relation}</td>
                <td className="nowrap">
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].text(r)}</Badge>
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

/** 把有错的行连同原因存成 CSV（带 BOM，Excel / WPS 打开不乱码），改好后可以直接再导入 */
function saveProblems(rows: ImportRow[]) {
  const cell = (v: string | number | null) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    ['原行号', '楼栋', '单元', '房号', '面积', '姓名', '手机号', '关系', '原因'],
    ...rows.map((r) => [r.line, r.building, r.unit, r.room, r.area, r.name, r.phone, r.relation, r.errors.join('；')]),
  ];
  const text = `﻿${lines.map((l) => l.map(cell).join(',')).join('\n')}\n`;
  saveFile(new Blob([text], { type: 'text/csv;charset=utf-8' }), '房屋居民导入_有错的行.csv');
}
