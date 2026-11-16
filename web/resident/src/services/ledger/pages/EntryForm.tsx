import { ScanText } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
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
  return {
    kind: e.kind,
    amount: String(e.amount_fen / 100),
    category: e.category,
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
    category: x.category,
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
  const [meta, reloadMeta, metaErr] = useLoad(getMeta);
  const [old, reloadOld, oldErr] = useLoad(() => (id ? getEntry(id) : Promise.resolve(null)), [id]);
  const title = id ? '改一笔' : receipt ? '核对小票' : '记一笔';
  const error = metaErr || oldErr;
  return (
    <div className="r-page lg-page">
      <NavBar title={title} />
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
          initial={old ? fromEntry(old) : receipt ? fromReceipt(receipt) : EMPTY}
        />
      )}
    </div>
  );
}

function Form({ meta, id, receipt, initial }: { meta: Meta; id?: string; receipt?: Receipt; initial: Draft }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const cats = d.kind === 'expense' ? meta.expense_categories : meta.income_categories;
  useEffect(() => {
    if (!(d.category in cats)) setD((x) => ({ ...x, category: Object.keys(cats)[0] }));
  }, [cats, d.category]);

  const fen = Math.round(Number.parseFloat(d.amount) * 100);
  const valid = Number.isFinite(fen) && fen > 0 && fen <= meta.limits.amount_max_fen;
  const save = async () => {
    const body: EntryIn = {
      kind: d.kind,
      amount_fen: fen,
      category: d.category,
      spent_on: d.spent_on,
      merchant: d.merchant,
      note: d.note,
      receipt_id: receipt?.id,
    };
    setBusy(true);
    try {
      if (id) await updateEntry(id, body);
      else await addEntry(body);
      toast(id ? '改好了' : '记好了');
      if (id) navigate(-1);
      else navigate(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll lg-scroll">
        {receipt && (
          <div className="lg-ai">
            <ScanText size={18} />
            <span>
              <Pill tone="blue">{receipt.label}</Pill>{' '}
              {receipt.result.readable ? receipt.tip : '这张没认清楚，请照小票填一下'}
              {receipt.result.amount_fen === null && receipt.result.readable && '；金额没认出来，请自己填'}
            </span>
          </div>
        )}
        <div className="lg-seg">
          {(Object.keys(meta.kinds) as Kind[]).map((k) => (
            <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => set({ kind: k })}>
              {meta.kinds[k]}
            </button>
          ))}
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
          <span className="lg-label">分类</span>
          <div className="lg-chips">
            {Object.entries(cats).map(([k, v]) => (
              <button key={k} type="button" aria-pressed={d.category === k} onClick={() => set({ category: k })}>
                {v}
              </button>
            ))}
          </div>
          <label className="lg-label" htmlFor="lg-day">
            日期
          </label>
          <input
            id="lg-day"
            className="lg-input"
            type="date"
            max={today()}
            value={d.spent_on}
            onChange={(e) => set({ spent_on: e.target.value })}
          />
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
        <Button block disabled={!valid || !d.spent_on} loading={busy} onClick={save}>
          {id ? '保存' : '记一笔'}
        </Button>
      </div>
    </>
  );
}
