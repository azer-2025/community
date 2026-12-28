import { Bell, CheckCircle2, Lock, Minus, Plus, ReceiptText, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { AppleChipGroup, Button } from '../../../components';
import { BASE, type Entry, today } from '../api';
import { getEntryCategoryName, getEntryNetFen } from '../custom-categories';
import {
  AvatarCircle,
  AvatarStackCard,
  type BarSegment,
  GlassMoreMenu,
  LedgerHeader,
  LedgerSheet,
  ProportionBarCard,
  SplitRequestCard,
  TopBannerToast,
} from '../SplitUi';
import {
  computeEqualFen,
  computeSharesFen,
  createDefaultSplit,
  deleteSplit,
  formatFenFixed,
  getSplitById,
  parseYuanToFen,
  type SplitMode,
  type SplitPerson,
  type SplitRecord,
  shortDateLabel,
  splitColorAt,
  upsertSplit,
  useSplitPeople,
} from '../split-store';

const MODE_OPTIONS: { value: SplitMode; label: string }[] = [
  { value: 'equal', label: '平摊' },
  { value: 'amount', label: '按金额' },
  { value: 'shares', label: '按份数' },
];

/**
 * 1:1 复刻截图 3 & 4 + 视频 00:00–00:18 的核心分账交互面板（平摊 / 按金额 / 按份数）。
 */
export function SplitBillEditor({
  record,
  people,
  onChange,
  onAddCustom,
  showMembersCard = true,
  showTotalCard = true,
  onEditBill,
  compactTotal = false,
}: {
  record: SplitRecord;
  people: SplitPerson[];
  onChange: (next: SplitRecord) => void;
  onAddCustom: (name: string) => SplitPerson | null;
  showMembersCard?: boolean;
  showTotalCard?: boolean;
  onEditBill?: () => void;
  compactTotal?: boolean;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const members = useMemo(
    () => record.memberIds.map((id) => people.find((p) => p.id === id)).filter((p): p is SplitPerson => Boolean(p)),
    [people, record.memberIds],
  );

  const equalMap = useMemo(
    () => computeEqualFen(record.totalFen, record.memberIds),
    [record.totalFen, record.memberIds],
  );
  const sharesCalc = useMemo(
    () => computeSharesFen(record.totalFen, record.memberIds, record.shares),
    [record.totalFen, record.memberIds, record.shares],
  );

  const activeFenMap =
    record.mode === 'equal' ? equalMap : record.mode === 'shares' ? sharesCalc.map : record.amountsFen;

  const assignedAmountFen = useMemo(
    () => record.memberIds.reduce((sum, id) => sum + Math.max(0, record.amountsFen[id] ?? 0), 0),
    [record.amountsFen, record.memberIds],
  );
  const remainFen = record.totalFen - assignedAmountFen;

  const toggleMember = (id: string) => {
    const exists = record.memberIds.includes(id);
    const nextIds = exists ? record.memberIds.filter((x) => x !== id) : [...record.memberIds, id];
    if (nextIds.length === 0) return;
    const nextEqual = computeEqualFen(record.totalFen, nextIds);
    const nextShares = { ...record.shares };
    for (const mid of nextIds) {
      if (!nextShares[mid]) nextShares[mid] = 1;
    }
    onChange({
      ...record,
      memberIds: nextIds,
      amountsFen:
        record.mode === 'equal' ? nextEqual : { ...record.amountsFen, [id]: exists ? 0 : (nextEqual[id] ?? 0) },
      shares: nextShares,
      paidIds: record.paidIds.filter((x) => nextIds.includes(x)),
    });
  };

  const setMode = (mode: SplitMode) => {
    if (mode === record.mode) return;
    let nextAmounts = record.amountsFen;
    if (mode === 'amount') {
      // 切到按金额时，若之前未填过则沿用当前平摊/份数金额
      const sum = record.memberIds.reduce((s, id) => s + (record.amountsFen[id] ?? 0), 0);
      if (sum === 0 && record.totalFen > 0) nextAmounts = activeFenMap;
    }
    setDrafts({});
    setFocusedId(null);
    onChange({ ...record, mode, amountsFen: nextAmounts });
  };

  const updateAmount = (id: string, raw: string) => {
    if (!/^\d*\.?\d{0,2}$/.test(raw)) return;
    setDrafts((prev) => ({ ...prev, [id]: raw }));
    onChange({
      ...record,
      amountsFen: { ...record.amountsFen, [id]: parseYuanToFen(raw) },
    });
  };

  const stepShare = (id: string, delta: number) => {
    const cur = record.shares[id] ?? 1;
    const next = Math.max(1, Math.min(99, cur + delta));
    onChange({ ...record, shares: { ...record.shares, [id]: next } });
  };

  const segments: BarSegment[] = members.map((m, idx) => ({
    key: m.id,
    label: m.name,
    value: record.mode === 'shares' ? (record.shares[m.id] ?? 1) : (activeFenMap[m.id] ?? 0),
    color: splitColorAt(idx),
  }));

  const payer = people.find((p) => p.id === record.payerId);
  const perEqual = members.length > 0 ? Math.round(record.totalFen / members.length) : 0;

  let barLeft = '每人应付';
  let barRight = `¥${formatFenFixed(perEqual)}`;
  let barTone: 'default' | 'accent' | 'ok' = 'default';
  if (record.mode === 'amount') {
    if (remainFen > 0) {
      barLeft = '待分配';
      barRight = `¥${formatFenFixed(remainFen)}`;
      barTone = 'accent';
    } else if (remainFen < 0) {
      barLeft = '超出总额';
      barRight = `¥${formatFenFixed(Math.abs(remainFen))}`;
      barTone = 'accent';
    } else {
      barLeft = '已全部分配';
      barRight = '¥0.00';
      barTone = 'ok';
    }
  } else if (record.mode === 'shares') {
    barLeft = '总份数';
    barRight = `${sharesCalc.totalShares} 份`;
  }

  return (
    <div className="sb-editor">
      {showMembersCard && (
        <AvatarStackCard
          label="分摊成员"
          people={people}
          selectedIds={record.memberIds}
          lockedIds={[record.payerId]}
          onToggle={toggleMember}
          onAddCustom={onAddCustom}
        />
      )}

      {showTotalCard &&
        (compactTotal ? (
          <section className="sb-card sb-total-compact">
            <div className="sb-total-info">
              <h2>{record.title}</h2>
              <small>
                {shortDateLabel(record.date)} · 由{payer?.name ?? '我'}垫付
              </small>
            </div>
            <div className="sb-total-num sm">
              <i>¥</i>
              <b>{formatFenFixed(record.totalFen)}</b>
            </div>
          </section>
        ) : (
          <section className="sb-card sb-total-card">
            <div className="sb-total-top">
              <div className="sb-total-info">
                <h2>{record.title}</h2>
                <small>
                  {shortDateLabel(record.date)} · 由{payer?.name ?? '我'}垫付
                </small>
              </div>
              {onEditBill && (
                <button type="button" className="sb-edit-link" onClick={onEditBill}>
                  编辑
                </button>
              )}
            </div>
            <div className="sb-total-bottom">
              <span className="sb-muted">总计</span>
              <div className="sb-total-num">
                <i>¥</i>
                <b>{formatFenFixed(record.totalFen)}</b>
              </div>
            </div>
          </section>
        ))}

      <AppleChipGroup
        options={MODE_OPTIONS}
        value={record.mode}
        onChange={setMode}
        ariaLabel="分摊方式"
        variant="track"
        fullWidth
      />

      <ProportionBarCard
        leftLabel={barLeft}
        rightValue={barRight}
        rightTone={barTone}
        segments={segments}
        total={record.mode === 'shares' ? sharesCalc.totalShares : record.totalFen}
      />

      <section className="sb-people-list" aria-label="成员分摊明细">
        {members.map((m) => {
          const fen = activeFenMap[m.id] ?? 0;
          const pct = record.totalFen > 0 ? Math.round((fen / record.totalFen) * 100) : 0;
          const isPayer = m.id === record.payerId;
          const shareCount = record.shares[m.id] ?? 1;
          const subText =
            record.mode === 'shares'
              ? `${shareCount} 份 · ¥${formatFenFixed(fen)}`
              : record.mode === 'amount'
                ? `占账单 ${pct}%`
                : isPayer
                  ? '已垫付账单'
                  : `占账单 ${pct}%`;

          return (
            <div key={m.id} className="sb-person-row">
              <AvatarCircle name={m.name} toneIdx={m.toneIdx} size={44} />
              <div className="sb-person-meta">
                <b>{m.name}</b>
                <small>{subText}</small>
              </div>

              {record.mode === 'equal' && (
                <>
                  {isPayer && (
                    <span className="sb-covered-pill">
                      <Lock size={11} strokeWidth={2.3} aria-hidden="true" />
                      已垫付
                    </span>
                  )}
                  <span className={`sb-amt-pill${isPayer ? ' is-muted' : ''}`}>
                    <i>¥</i>
                    {formatFenFixed(fen)}
                  </span>
                </>
              )}

              {record.mode === 'amount' && (
                <label className={`sb-amt-input-pill${focusedId === m.id ? ' is-focused' : ''}`}>
                  <i>¥</i>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`${m.name}应付金额`}
                    value={
                      focusedId === m.id ? (drafts[m.id] ?? (fen ? (fen / 100).toString() : '')) : formatFenFixed(fen)
                    }
                    onFocus={() => {
                      setFocusedId(m.id);
                      setDrafts((prev) => ({ ...prev, [m.id]: fen ? (fen / 100).toString() : '' }));
                    }}
                    onBlur={() => {
                      setFocusedId(null);
                      setDrafts((prev) => {
                        const copy = { ...prev };
                        delete copy[m.id];
                        return copy;
                      });
                    }}
                    onChange={(e) => updateAmount(m.id, e.target.value)}
                  />
                </label>
              )}

              {record.mode === 'shares' && (
                <fieldset className="sb-share-stepper" aria-label={`${m.name}份数`}>
                  <button
                    type="button"
                    className="sb-step-btn"
                    aria-label={`减少${m.name}份数`}
                    disabled={shareCount <= 1}
                    onClick={() => stepShare(m.id, -1)}
                  >
                    <Minus size={13} strokeWidth={2.5} />
                  </button>
                  <button
                    type="button"
                    className="sb-step-val"
                    aria-label={`当前${shareCount}份，点击加一`}
                    onClick={() => stepShare(m.id, 1)}
                  >
                    ×{shareCount}
                  </button>
                  <button
                    type="button"
                    className="sb-step-btn"
                    aria-label={`增加${m.name}份数`}
                    onClick={() => stepShare(m.id, 1)}
                  >
                    <Plus size={13} strokeWidth={2.5} />
                  </button>
                </fieldset>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

/** 独立「分账」全屏页：支持编辑模式（截图 3/4）与收款单模式（截图 2）一键切换 */
export default function SplitBill() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const entryState = (location.state as { entry?: Entry; view?: 'request' | 'edit' } | null) ?? null;

  const { people, addCustom } = useSplitPeople();
  const [view, setView] = useState<'edit' | 'request'>(entryState?.view ?? 'edit');
  const [record, setRecord] = useState<SplitRecord>(() => {
    if (id) {
      const existing = getSplitById(id);
      if (existing) return existing;
    }
    if (entryState?.entry) {
      const e = entryState.entry;
      const catName = getEntryCategoryName(e);
      return createDefaultSplit({
        id: `entry-${e.id}`,
        entryId: e.id,
        title: e.merchant || catName,
        date: e.spent_on,
        note: e.note || `${catName} · 家庭账本`,
        totalFen: getEntryNetFen(e),
      });
    }
    return createDefaultSplit({ id: id || `split-${Date.now().toString(36)}` });
  });

  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editTotal, setEditTotal] = useState('');
  const [editNote, setEditNote] = useState('');
  const [banner, setBanner] = useState<{ id: number; title: string; subtitle: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  const persist = useCallback((next: SplitRecord) => {
    setRecord(next);
    upsertSplit(next);
  }, []);

  useEffect(() => {
    if (!id) return;
    const found = getSplitById(id);
    if (found) setRecord(found);
  }, [id]);

  const openEditSheet = () => {
    setEditTitle(record.title);
    setEditTotal((record.totalFen / 100).toFixed(2));
    setEditNote(record.note);
    setEditOpen(true);
  };

  const saveBillEdit = () => {
    const nextFen = parseYuanToFen(editTotal);
    if (nextFen <= 0) return;
    persist({
      ...record,
      title: editTitle.trim() || '未命名账单',
      totalFen: nextFen,
      note: editNote.trim(),
      amountsFen: record.mode === 'equal' ? computeEqualFen(nextFen, record.memberIds) : record.amountsFen,
    });
    setEditOpen(false);
  };

  const togglePaid = (personId: string) => {
    const paid = record.paidIds.includes(personId);
    const nextPaid = paid ? record.paidIds.filter((x) => x !== personId) : [...record.paidIds, personId];
    persist({ ...record, paidIds: nextPaid });
  };

  const triggerRemind = () => {
    const per = record.memberIds.length ? Math.round(record.totalFen / record.memberIds.length) : 0;
    setBanner({
      id: Date.now(),
      title: '已设置收款提醒',
      subtitle: `人均 ¥${formatFenFixed(per)} · 明天 09:00 提醒`,
    });
  };

  const menuItems =
    view === 'edit'
      ? [
          {
            key: 'req',
            label: '查看分账收款单',
            icon: <ReceiptText size={16} />,
            onClick: () => {
              upsertSplit(record);
              setView('request');
            },
          },
          {
            key: 'remind',
            label: '稍后提醒成员',
            icon: <Bell size={16} />,
            onClick: triggerRemind,
          },
          {
            key: 'reset',
            label: '重置为平均分摊',
            icon: <RotateCcw size={16} />,
            onClick: () => {
              const shares: Record<string, number> = {};
              for (const mid of record.memberIds) shares[mid] = 1;
              persist({
                ...record,
                mode: 'equal',
                amountsFen: computeEqualFen(record.totalFen, record.memberIds),
                shares,
              });
            },
          },
          {
            key: 'del',
            label: '删除本次分账',
            icon: <Trash2 size={16} />,
            danger: true,
            dividerBefore: true,
            onClick: () => setConfirmDel(true),
          },
        ]
      : [
          {
            key: 'remind',
            label: '稍后提醒我',
            icon: <Bell size={16} />,
            onClick: triggerRemind,
          },
          {
            key: 'edit',
            label: '返回编辑分账',
            icon: <ReceiptText size={16} />,
            onClick: () => setView('edit'),
          },
          {
            key: 'allpaid',
            label: '全部标为已结清',
            icon: <CheckCircle2 size={16} />,
            onClick: () => persist({ ...record, paidIds: [...record.memberIds] }),
          },
          {
            key: 'del',
            label: '取消本次分账',
            icon: <Trash2 size={16} />,
            danger: true,
            dividerBefore: true,
            onClick: () => setConfirmDel(true),
          },
        ];

  return (
    <div className="r-page sb-page">
      <LedgerHeader
        title={view === 'request' ? '分账请求' : '分账'}
        leftIcon={view === 'request' ? 'close' : 'back'}
        onBack={view === 'request' && entryState?.view !== 'request' ? () => setView('edit') : undefined}
        right={<GlassMoreMenu items={menuItems} />}
      />

      <div className="r-scroll sb-scroll">
        {view === 'request' ? (
          <SplitRequestCard record={record} people={people} onTogglePaid={togglePaid} />
        ) : (
          <SplitBillEditor
            record={record}
            people={people}
            onChange={persist}
            onAddCustom={addCustom}
            onEditBill={openEditSheet}
          />
        )}
      </div>

      {view === 'edit' && (
        <div className="sb-bottom-bar">
          <Button
            block
            onClick={() => {
              upsertSplit(record);
              setView('request');
            }}
          >
            生成分账收款单
          </Button>
        </div>
      )}

      {editOpen && (
        <LedgerSheet
          title="编辑账单信息"
          subtitle={shortDateLabel(record.date || today())}
          onClose={() => setEditOpen(false)}
        >
          <div className="sb-sheet-form">
            <label className="sb-field">
              <span>账单名称</span>
              <input
                type="text"
                maxLength={40}
                value={editTitle}
                placeholder="例如：周末家庭聚餐"
                onChange={(e) => setEditTitle(e.target.value)}
              />
            </label>
            <label className="sb-field">
              <span>总金额（元）</span>
              <input
                type="text"
                inputMode="decimal"
                value={editTotal}
                placeholder="0.00"
                onChange={(e) => {
                  if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setEditTotal(e.target.value);
                }}
              />
            </label>
            <label className="sb-field">
              <span>备注（选填）</span>
              <input
                type="text"
                maxLength={80}
                value={editNote}
                placeholder="写一句给大家的留言"
                onChange={(e) => setEditNote(e.target.value)}
              />
            </label>
            <div className="sb-sheet-actions">
              <Button kind="ghost" type="button" onClick={() => setEditOpen(false)}>
                取消
              </Button>
              <Button type="button" disabled={parseYuanToFen(editTotal) <= 0} onClick={saveBillEdit}>
                保存修改
              </Button>
            </div>
          </div>
        </LedgerSheet>
      )}

      {confirmDel && (
        <LedgerSheet
          title="删除本次分账记录？"
          subtitle="不会删除家庭账本中的原始账目"
          onClose={() => setConfirmDel(false)}
        >
          <div className="sb-sheet-actions">
            <Button kind="ghost" type="button" onClick={() => setConfirmDel(false)}>
              取消
            </Button>
            <Button
              kind="danger"
              type="button"
              onClick={() => {
                deleteSplit(record.id);
                setConfirmDel(false);
                navigate(BASE, { replace: true });
              }}
            >
              确认删除
            </Button>
          </div>
        </LedgerSheet>
      )}

      <TopBannerToast banner={banner} onUndo={() => setBanner(null)} onDismiss={() => setBanner(null)} />
    </div>
  );
}
