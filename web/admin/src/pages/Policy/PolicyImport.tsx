import { ArrowLeft, Download, Upload } from 'lucide-react';
import { useState } from 'react';
import { download } from '../../api/client';
import type { PolicyImportItem, PolicyImportPreview, PolicyImportResult } from '../../api/policy';
import {
  ActionBar,
  Badge,
  FileDrop,
  ImportDone,
  ImportSteps,
  PageHead,
  Segmented,
  Stat,
  type Tone,
  useImportFlow,
  useToast,
} from '../../components';

type Filter = 'all' | PolicyImportItem['action'];
const ACTION: Record<PolicyImportItem['action'], { tone: Tone; text: string }> = {
  new: { tone: 'green', text: '新增' },
  replace: { tone: 'blue', text: '覆盖' },
  error: { tone: 'red', text: '有错' },
};

/** 导入政策 Excel（B2-39）：四张工作表按编号归成一条政策，一条里有一行出错整条不导入。 */
export default function PolicyImport({ onBack, onImported }: { onBack: () => void; onImported: () => void }) {
  const toast = useToast();
  const flow = useImportFlow<PolicyImportPreview, PolicyImportResult>('/api/policies/import', onImported);
  return (
    <div className="page pol-page">
      <PageHead
        title="导入政策"
        sub="按 docs/policy.md 第 6 节的格式：一个文件 4 个工作表（政策、条件、材料、渠道），先预览，确认后才写入"
        actions={
          <>
            <button className="btn" onClick={onBack}>
              <ArrowLeft size={15} />
              返回政策列表
            </button>
            <button
              className="btn"
              onClick={() => download('/api/policies/import-template').catch((e) => toast(e.message, 'err'))}
            >
              <Download size={15} />
              下载模板
            </button>
          </>
        }
      />
      <ImportSteps step={flow.step} />
      {flow.result ? (
        <>
          <ImportDone
            actions={
              <>
                <button className="btn" onClick={flow.restart}>
                  继续导入
                </button>
                <button className="btn primary" onClick={onBack}>
                  返回政策列表
                </button>
              </>
            }
          >
            新增 <b>{flow.result.new}</b> 条、覆盖 <b>{flow.result.replace}</b> 条
            {flow.result.errors > 0 && (
              <>
                ；有错没导入 <b className="red">{flow.result.errors}</b> 条，见下表
              </>
            )}
            。导入的政策保持文件里写的状态，上架的要再点「写入知识库」。
          </ImportDone>
          {flow.result.items.length > 0 && <ItemTable items={flow.result.items} />}
        </>
      ) : flow.preview ? (
        <Preview preview={flow.preview} busy={flow.busy} onConfirm={flow.confirm} onRestart={flow.restart} />
      ) : (
        <FileDrop
          busy={flow.busy}
          accept=".xlsx"
          hint="只收 Excel（.xlsx）；上传后先预览，不会直接写入"
          onPick={flow.check}
        >
          <ul>
            <li>首批政策 docs/policy-data/policies-wave1.xlsx 就是这个格式，可以直接导入。</li>
            <li>一条政策一行；条件、材料、渠道每项一行，用「编号」对到政策上。</li>
            <li>系统里已有同编号的整条覆盖：条件、材料、渠道也换成文件里的。</li>
            <li>结构化条件按「政策库规则」逐行检查：字段、比较方式、取值不合的整条不导入。</li>
            <li>状态写「上架」的，要填了核对、有办理渠道、没过失效日期。</li>
          </ul>
        </FileDrop>
      )}
    </div>
  );
}

function Preview({
  preview,
  busy,
  onConfirm,
  onRestart,
}: {
  preview: PolicyImportPreview;
  busy: boolean;
  onConfirm: () => void;
  onRestart: () => void;
}) {
  const [filter, setFilter] = useState<Filter>(preview.errors ? 'error' : 'all');
  const counts: Record<Filter, number> = {
    all: preview.total,
    error: preview.errors,
    new: preview.new,
    replace: preview.replace,
  };
  const options = (
    [
      ['all', '全部'],
      ['error', '有错'],
      ['new', '新增'],
      ['replace', '覆盖'],
    ] as const
  )
    .filter(([v]) => v === 'all' || counts[v] > 0)
    .map(([value, label]) => ({ value, label: `${label} ${counts[value]}` }));
  const ok = preview.new + preview.replace;
  return (
    <>
      <div className="stats">
        <Stat label="文件里共" value={preview.total} unit="条" foot={preview.file} />
        <Stat label="新增" value={preview.new} unit="条" />
        <Stat label="覆盖" value={preview.replace} unit="条" foot="系统里已有同编号的，整条换成文件里的" />
        <Stat
          label="有错，不导入"
          value={preview.errors}
          unit="条"
          tone={preview.errors ? 'red' : undefined}
          foot={preview.errors ? '原因写在每条后面' : '没有错误'}
        />
      </div>
      {preview.orphans.length > 0 && (
        <div className="pol-errors">
          <strong>这 {preview.orphans.length} 行对不上政策，不会导入：</strong>
          <ul>
            {preview.orphans.map((o) => (
              <li key={`${o.sheet}-${o.line}`}>
                「{o.sheet}」第 {o.line} 行：{o.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="toolbar">
        <Segmented value={filter} onChange={setFilter} options={options} />
      </div>
      <ItemTable items={filter === 'all' ? preview.items : preview.items.filter((i) => i.action === filter)} />
      <ActionBar
        note={
          preview.errors > 0
            ? `有错的 ${preview.errors} 条整条不导入。可以改好表格重新上传；也可以先导入其余的，改好后再导一次（同编号会覆盖）。`
            : '核对无误后点确认导入。'
        }
      >
        <button className="btn" onClick={onRestart} disabled={busy}>
          重新选择文件
        </button>
        <button className="btn primary" onClick={onConfirm} disabled={busy || ok === 0}>
          <Upload size={15} />
          {busy ? '正在导入…' : ok === 0 ? '没有可导入的政策' : `确认导入 ${ok} 条`}
        </button>
      </ActionBar>
    </>
  );
}

function ItemTable({ items }: { items: PolicyImportItem[] }) {
  return (
    <div className="card">
      <table className="table compact imp-table">
        <thead>
          <tr>
            <th>编号</th>
            <th>名称</th>
            <th>主题</th>
            <th>状态</th>
            <th className="r" title="条件 · 材料 · 渠道">
              条件 · 材料 · 渠道
            </th>
            <th>处理</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={`${i.code}-${i.line}`} className={i.action === 'error' ? 'imp-err' : ''}>
              <td className="mono-soft nowrap">{i.code}</td>
              <td className="pol-name">{i.name}</td>
              <td className="nowrap">
                {i.topic}
                <span className="sub">{i.audience}</span>
              </td>
              <td className="nowrap">{i.status}</td>
              <td className="r nowrap">
                {i.conditions} · {i.materials} · {i.channels}
              </td>
              <td className="nowrap">
                <Badge tone={ACTION[i.action].tone}>{ACTION[i.action].text}</Badge>
              </td>
              <td className="imp-why">
                {i.problems.map((p) => (
                  <span key={`${p.sheet}-${p.line}-${p.message}`} className="red">
                    「{p.sheet}」第 {p.line} 行：{p.message}
                  </span>
                ))}
                {i.notes.map((n) => (
                  <span key={n} className="muted">
                    {n}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
