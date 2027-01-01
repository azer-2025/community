import { Plus, X } from 'lucide-react';
import { type CSSProperties, Fragment, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  Pill,
  Sk,
  Skeleton,
  SourceBadge,
  useLoad,
  useToast,
} from '../../../components';
import { AppleDatePicker } from '../../../components/ApplePickers';
import { consumeLedgerDraft, type SourceMeta } from '../../../lib/link-bus';
import {
  addEntry,
  BASE,
  type Entry,
  type EntryIn,
  getEntry,
  getMeta,
  type Kind,
  type Meta,
  type Receipt,
  today,
  updateEntry,
} from '../api';
import {
  addCustomCategory,
  CUSTOM_CAT_EMOJIS,
  getEntryCategoryKey,
  getEntryCustomCategory,
  isCustomCategoryId,
  removeCustomCategory,
  setEntryCustomCategory,
  useCustomCategories,
} from '../custom-categories';
import { LedgerHeader } from '../SplitUi';

interface Draft {
  kind: Kind;
  amount: string;
  category: string;
  spent_on: string;
  merchant: string;
  note: string;
}

const EMPTY: Draft = { kind: 'expense', amount: '', category: 'grocery', spent_on: today(), merchant: '', note: '' };

function fromEntry(e: Entry): Draft {
  const custom = getEntryCustomCategory(e.id);
  return {
    kind: e.kind,
    amount: String(e.amount_fen / 100),
    category: custom ? custom.id : getEntryCategoryKey(e),
    spent_on: e.spent_on,
    merchant: e.merchant,
    note: e.note,
  };
}

function fromReceipt(r: Receipt): Draft {
  const x = r.result;
  return {
    ...EMPTY,
    amount: x.amount_fen === null ? '' : String(x.amount_fen / 100),
    category: x.category ?? 'grocery',
    spent_on: x.spent_on ?? today(),
    merchant: x.merchant,
    note: x.items.slice(0, 4).join('、').slice(0, 60),
  };
}

/** 分类和原来那笔还没回来：支出/收入切换、金额大字、分类胶囊（三排）、日期、商家、备注三个输入框，底部按钮 */
function FormSkeleton({ edit }: { edit: boolean }) {
  return (
    <>
      <Skeleton className="r-scroll lg-scroll">
        <Sk h={44} r={12} className="lg-sk-seg" />
        <div className="r-card">
          <span className="lg-label">金额（元）</span>
          <div className="lg-amount">
            <Sk w={150} h={34} r={9} style={{ margin: '4px 0' }} />
          </div>
          <span className="lg-label">分类</span>
          <div className="lg-chips">
            {[58, 58, 58, 58, 88, 88, 58, 58, 58, 58, 58, 58].map((w, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
              <Sk key={k} w={w} h={36} r={18} />
            ))}
          </div>
          {['日期', '在哪儿花的（选填）', '备注（选填）'].map((k) => (
            <Fragment key={k}>
              <span className="lg-label">{k}</span>
              <Sk w="100%" h={44} r={12} />
            </Fragment>
          ))}
        </div>
      </Skeleton>
      <div className="lg-actions">
        <Button block disabled>
          {edit ? '保存' : '记一笔'}
        </Button>
      </div>
    </>
  );
}

/** 记一笔 / 改一笔；拍小票认完也到这里，识别结果预填好，居民核对后才入账。 */
export default function EntryForm() {
  const { id } = useParams();
  const receipt = (useLocation().state as { receipt?: Receipt } | null)?.receipt;
  const [linkDraft] = useState(() => (id || receipt ? null : consumeLedgerDraft()));
  const [meta, reloadMeta, metaErr] = useLoad(getMeta);
  const [old, reloadOld, oldErr] = useLoad(() => (id ? getEntry(id) : Promise.resolve(null)), [id]);
  const title = id ? '改一笔' : receipt ? '核对小票' : '记一笔';
  const error = metaErr || oldErr;
  return (
    <div className={receipt ? 'r-page lg-page lg-review' : 'r-page lg-page'}>
      <LedgerHeader title={title} />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadOld();
          }}
        />
      ) : !meta || old === undefined ? (
        <FormSkeleton edit={!!id} />
      ) : (
        <Form
          meta={meta}
          id={id}
          receipt={receipt}
          linkSource={linkDraft?.source}
          initial={
            old
              ? fromEntry(old)
              : receipt
                ? fromReceipt(receipt)
                : linkDraft
                  ? {
                      ...EMPTY,
                      amount: linkDraft.amount,
                      category: linkDraft.category || 'grocery',
                      merchant: linkDraft.merchant || '',
                      note: linkDraft.note || '',
                      spent_on: linkDraft.spentOn || today(),
                    }
                  : EMPTY
          }
        />
      )}
    </div>
  );
}

function Form({
  meta,
  id,
  receipt,
  linkSource,
  initial,
}: {
  meta: Meta;
  id?: string;
  receipt?: Receipt;
  linkSource?: SourceMeta;
  initial: Draft;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const navigate = useNavigate();
  const toast = useToast();
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const cats = d.kind === 'expense' ? meta.expense_categories : meta.income_categories;
  const { items: customCats } = useCustomCategories(d.kind);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState<string>(CUSTOM_CAT_EMOJIS[0]);

  useEffect(() => {
    const validBuiltin = d.category in cats;
    const validCustom = customCats.some((c) => c.id === d.category);
    if (!validBuiltin && !validCustom) {
      setD((x) => ({ ...x, category: Object.keys(cats)[0] }));
    }
  }, [cats, customCats, d.category]);

  const handleCreateCategory = () => {
    const created = addCustomCategory(d.kind, newCatName, newCatEmoji);
    if (!created) return;
    set({ category: created.id });
    setNewCatName('');
    setAddingCat(false);
    toast(`已添加分类「${created.name}」`);
  };

  const handleRemoveCategory = (catId: string, catName: string) => {
    removeCustomCategory(catId);
    if (d.category === catId) {
      set({ category: Object.keys(cats)[0] });
    }
    toast(`已移除自定义分类「${catName}」`);
  };

  const fen = Math.round(Number.parseFloat(d.amount) * 100);
  const valid =
    (!receipt || /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(d.amount)) &&
    Number.isFinite(fen) &&
    fen > 0 &&
    fen <= meta.limits.amount_max_fen;
  const save = async () => {
    if (busy || !valid || !d.spent_on || (receipt && d.spent_on > today())) return;
    setSaveError('');
    const chosenCustom = isCustomCategoryId(d.category) ? (customCats.find((c) => c.id === d.category) ?? null) : null;
    const backendCategory = chosenCustom ? (d.kind === 'expense' ? 'other' : 'other_income') : d.category;
    const body: EntryIn = {
      kind: d.kind,
      amount_fen: fen,
      category: backendCategory,
      spent_on: d.spent_on,
      merchant: d.merchant,
      note: d.note,
      receipt_id: receipt?.id,
    };
    setBusy(true);
    try {
      const saved = id ? await updateEntry(id, body) : await addEntry(body);
      setEntryCustomCategory(saved.id, chosenCustom);
      window.dispatchEvent(new Event('hys-ledger-entries-changed'));
      toast(id ? '改好了' : '记好了');
      if (id) navigate(-1);
      else if (receipt) navigate(`${BASE}/entry/${saved.id}`, { replace: true });
      else navigate(BASE, { replace: true });
    } catch (e) {
      if (receipt) setSaveError((e as Error).message);
      else toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll lg-scroll">
        {linkSource && (
          <div style={{ margin: '8px 16px 2px' }}>
            <SourceBadge {...linkSource} />
          </div>
        )}
        {receipt && (
          <div className="lg-ai">
            <Emoji e="🧾" size={19} />
            <span>
              <Pill tone="blue">{receipt.label}</Pill>{' '}
              {receipt.result.readable ? receipt.tip : '这张没认清楚，请照小票填一下'}
              {receipt.result.amount_fen === null && receipt.result.readable && '；金额没认出来，请自己填'}
              {!receipt.result.spent_on && '；日期未识别，请核对'}
            </span>
            <button type="button" disabled={busy} onClick={() => navigate(`${BASE}/scan`, { replace: true })}>
              重拍
            </button>
          </div>
        )}
        <div style={{ margin: '10px 16px 12px' }}>
          <AppleChipGroup
            options={(Object.keys(meta.kinds) as Kind[]).map((k) => ({ value: k, label: meta.kinds[k] }))}
            value={d.kind}
            onChange={(k) => set({ kind: k })}
            ariaLabel="收支类型"
            variant="track"
            fullWidth
          />
        </div>
        <div className="r-card">
          <label className="lg-label" htmlFor="lg-amount">
            金额（元）
          </label>
          <div className="lg-amount">
            <span>¥</span>
            <input
              id="lg-amount"
              inputMode="decimal"
              placeholder="0.00"
              value={d.amount}
              onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })}
            />
          </div>
          {receipt && !valid && d.amount && (
            <p role="alert" className="lg-capture-error">
              请填写有效金额，最多两位小数
            </p>
          )}
          <span className="lg-label">分类</span>
          <div className="sb-cat-anchor">
            <CategoryChips
              cats={cats}
              customCats={customCats}
              active={d.category}
              addingCat={addingCat}
              onSelect={(category) => set({ category })}
              onRemove={handleRemoveCategory}
              onToggleAdd={() => setAddingCat((v) => !v)}
            />
            {addingCat && (
              <div className="sb-cat-popover" role="dialog" aria-label="添加自定义分类">
                <div className="sb-cat-pop-head">
                  <b>新建{d.kind === 'expense' ? '支出' : '收入'}分类</b>
                  <button
                    type="button"
                    className="sb-cat-pop-close"
                    aria-label="收起新建分类"
                    onClick={() => setAddingCat(false)}
                  >
                    <X size={14} strokeWidth={2.4} />
                  </button>
                </div>
                <EmojiGlideGrid value={newCatEmoji} onChange={setNewCatEmoji} />
                <div className="sb-cat-input-row">
                  <input
                    type="text"
                    maxLength={10}
                    placeholder="输入分类名，如：咖啡、宠物"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateCategory();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="sb-cat-add-btn"
                    disabled={!newCatName.trim()}
                    onClick={handleCreateCategory}
                  >
                    添加
                  </button>
                </div>
              </div>
            )}
          </div>
          <span className="lg-label">日期</span>
          <AppleDatePicker max={today()} value={d.spent_on} onChange={(v) => set({ spent_on: v })} ariaLabel="日期" />
          {receipt && (!d.spent_on || d.spent_on > today()) && (
            <p role="alert" className="lg-capture-error">
              请选择今天或之前的日期
            </p>
          )}
          <label className="lg-label" htmlFor="lg-merchant">
            {d.kind === 'expense' ? '在哪儿花的' : '从哪儿来的'}（选填）
          </label>
          <input
            id="lg-merchant"
            className="lg-input"
            maxLength={meta.limits.merchant}
            placeholder={d.kind === 'expense' ? '如：鲜丰生鲜' : '如：单位'}
            value={d.merchant}
            onChange={(e) => set({ merchant: e.target.value })}
          />
          <label className="lg-label" htmlFor="lg-note">
            备注（选填）
          </label>
          <input
            id="lg-note"
            className="lg-input"
            maxLength={meta.limits.note}
            placeholder="买了什么、给谁买的"
            value={d.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </div>
      </div>
      <div className="lg-actions">
        {receipt && saveError && (
          <p role="alert" className="lg-capture-error">
            {saveError}
          </p>
        )}
        <Button
          block
          disabled={!valid || !d.spent_on || (!!receipt && d.spent_on > today())}
          loading={busy}
          onClick={save}
        >
          {id ? '保存' : receipt ? '确认入账' : '记一笔'}
        </Button>
      </div>
    </>
  );
}

function useGlideRect(containerRef: RefObject<HTMLElement | null>, activeKey: string, depsCount: number) {
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [animated, setAnimated] = useState(false);

  useLayoutEffect(() => {
    void activeKey;
    void depsCount;
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const target = el.querySelector<HTMLElement>('[data-glide-active="true"]');
      if (!target) {
        setRect(null);
        return;
      }
      setRect({
        x: target.offsetLeft,
        y: target.offsetTop,
        w: target.offsetWidth,
        h: target.offsetHeight,
      });
    };
    measure();
    const raf = requestAnimationFrame(() => setAnimated(true));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [containerRef, activeKey, depsCount]);

  if (!rect) return null;
  const style: CSSProperties = {
    transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
    width: rect.w,
    height: rect.h,
    transition: animated ? undefined : 'none',
  };
  return style;
}

function CategoryChips({
  cats,
  customCats,
  active,
  addingCat,
  onSelect,
  onRemove,
  onToggleAdd,
}: {
  cats: Record<string, string>;
  customCats: { id: string; name: string; emoji: string }[];
  active: string;
  addingCat: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string, name: string) => void;
  onToggleAdd: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const entries = Object.entries(cats);
  const gliderStyle = useGlideRect(wrapRef, active, entries.length + customCats.length);

  return (
    <div ref={wrapRef} className="ap-chip-group">
      {gliderStyle && <span className="ap-chip-thumb is-anim" style={gliderStyle} aria-hidden="true" />}
      {entries.map(([k, v]) => {
        const isOn = active === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={isOn}
            data-glide-active={isOn ? 'true' : undefined}
            className={`ap-chip-item${isOn ? ' is-on' : ''}`}
            onClick={() => onSelect(k)}
          >
            {v}
          </button>
        );
      })}
      {customCats.map((c) => {
        const isOn = active === c.id;
        return (
          <span
            key={c.id}
            data-glide-active={isOn ? 'true' : undefined}
            className={`ap-chip-item lg-chip-custom-wrap${isOn ? ' is-on on' : ''}`}
            style={{ padding: '0 8px 0 12px' }}
          >
            <button type="button" className="lg-chip-custom" aria-pressed={isOn} onClick={() => onSelect(c.id)}>
              <span aria-hidden="true">{c.emoji}</span>
              <span>{c.name}</span>
            </button>
            <button
              type="button"
              className="lg-chip-del"
              aria-label={`删除分类${c.name}`}
              onClick={() => onRemove(c.id, c.name)}
            >
              <X size={13} strokeWidth={2.4} />
            </button>
          </span>
        );
      })}
      <button type="button" className="ap-chip-item lg-chip-add" aria-expanded={addingCat} onClick={onToggleAdd}>
        <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
        自定义
      </button>
    </div>
  );
}

function EmojiGlideGrid({ value, onChange }: { value: string; onChange: (em: string) => void }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const gliderStyle = useGlideRect(gridRef, value, CUSTOM_CAT_EMOJIS.length);

  return (
    <div ref={gridRef} className="sb-emoji-grid">
      {gliderStyle && <span className="sb-emoji-glider" style={gliderStyle} aria-hidden="true" />}
      {CUSTOM_CAT_EMOJIS.map((em) => (
        <button
          key={em}
          type="button"
          data-glide-active={value === em ? 'true' : undefined}
          className={`sb-emoji-btn${value === em ? ' on' : ''}`}
          aria-label={`选择图标${em}`}
          aria-pressed={value === em}
          onClick={() => onChange(em)}
        >
          {em}
        </button>
      ))}
    </div>
  );
}
